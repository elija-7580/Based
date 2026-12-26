// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Meeting-Aufnahme in der Mac-App (14.12.2026): Systemton, also was die anderen im Call sagen. WKWebView kennt kein
// getDisplayMedia mit Ton, deshalb nimmt die Hülle den Ausgang selbst auf: Core-Audio-Tap (macOS 14.2+) auf dem
// Standard-Ausgabegerät über cpal (Apache-2.0, Loopback auf macOS). macOS fragt beim ersten Mal nach
// „Nur Systemaudio aufnehmen“ (NSAudioCaptureUsageDescription in Info.plist); ohne Freigabe kommt nur Stille.
//
// Die Oberfläche holt etwa jede Sekunde ab, was seitdem kam: 16 kHz, mono, i16 little endian (`system_audio_take`).
// 16 kHz reicht für Sprache und ist das, was Whisper ohnehin braucht.

use std::sync::{mpsc, Arc, Mutex};

pub const RATE: u32 = 16_000;

/// Gemeinsamer Puffer zwischen Audio-Thread und Abholer.
type Buffer = Arc<Mutex<Vec<i16>>>;

struct Running {
    stop: mpsc::Sender<()>,
    buffer: Buffer,
}

static RUNNING: Mutex<Option<Running>> = Mutex::new(None);

/// "ok", "old-macos" (vor 14.2 gibt es keine Audio-Taps) oder "unsupported" (nicht macOS).
pub fn status() -> &'static str {
    #[cfg(target_os = "macos")]
    {
        // Die Version ändert sich nicht, solange die App läuft: `sw_vers` nur einmal starten.
        static HAS_TAPS: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
        if *HAS_TAPS.get_or_init(|| macos_at_least(14, 2)) {
            "ok"
        } else {
            "old-macos"
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        "unsupported"
    }
}

#[cfg(target_os = "macos")]
fn macos_at_least(major: u32, minor: u32) -> bool {
    let out = std::process::Command::new("/usr/bin/sw_vers").arg("-productVersion").output();
    let Ok(out) = out else { return false };
    let text = String::from_utf8_lossy(&out.stdout);
    let mut parts = text.trim().split('.').map(|p| p.parse::<u32>().unwrap_or(0));
    let (a, b) = (parts.next().unwrap_or(0), parts.next().unwrap_or(0));
    (a, b) >= (major, minor)
}

/// Startet die Aufnahme des Systemtons. Läuft schon eine, wird sie ersetzt.
pub fn start() -> Result<u32, String> {
    if status() != "ok" {
        return Err("System audio needs macOS 14.2 or later.".into());
    }
    stop();
    let buffer: Buffer = Arc::new(Mutex::new(Vec::new()));
    let (stop_tx, stop_rx) = mpsc::channel::<()>();
    let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();
    let buf = buffer.clone();
    // Der Stream lebt in einem eigenen Thread, bis `stop` kommt (cpal-Streams sind nicht überall Send).
    std::thread::Builder::new()
        .name("based-system-audio".into())
        .spawn(move || {
            let built = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| imp::open(buf)))
                .unwrap_or_else(|_| Err("System audio couldn't start.".into()));
            match built {
                Ok(stream) => {
                    let _ = ready_tx.send(Ok(()));
                    let _ = stop_rx.recv();
                    drop(stream);
                }
                Err(e) => {
                    let _ = ready_tx.send(Err(e));
                }
            }
        })
        .map_err(|e| e.to_string())?;
    match ready_rx.recv_timeout(std::time::Duration::from_secs(10)) {
        Ok(Ok(())) => {
            if let Ok(mut r) = RUNNING.lock() {
                *r = Some(Running { stop: stop_tx, buffer });
            }
            Ok(RATE)
        }
        Ok(Err(e)) => Err(e),
        Err(_) => {
            let _ = stop_tx.send(());
            Err("System audio didn't start in time.".into())
        }
    }
}

/// Alles seit dem letzten Abholen, als i16 little endian.
pub fn take() -> Vec<u8> {
    let samples = RUNNING
        .lock()
        .ok()
        .and_then(|r| r.as_ref().map(|r| r.buffer.clone()))
        .map(|b| b.lock().map(|mut v| std::mem::take(&mut *v)).unwrap_or_default())
        .unwrap_or_default();
    let mut out = Vec::with_capacity(samples.len() * 2);
    for s in samples {
        out.extend_from_slice(&s.to_le_bytes());
    }
    out
}

pub fn stop() {
    if let Ok(mut r) = RUNNING.lock() {
        if let Some(running) = r.take() {
            let _ = running.stop.send(());
        }
    }
}

/// Mischt auf mono, filtert (Tiefpass gegen Aliasing) und rechnet linear auf 16 kHz herunter.
pub struct Downmix {
    channels: usize,
    step: f64,
    t: f64,
    prev: f32,
    lp: f32,
    alpha: f32,
}

impl Downmix {
    pub fn new(source_rate: u32, channels: u16) -> Self {
        let fs = source_rate.max(1) as f32;
        let cutoff = 7_000f32.min(fs * 0.45);
        Self {
            channels: channels.max(1) as usize,
            step: source_rate.max(1) as f64 / RATE as f64,
            t: 0.0,
            prev: 0.0,
            lp: 0.0,
            alpha: 1.0 - (-2.0 * std::f32::consts::PI * cutoff / fs).exp(),
        }
    }

    /// `frames`: verschränkte Samples (-1.0 … 1.0).
    pub fn push(&mut self, frames: impl Iterator<Item = f32>, out: &mut Vec<i16>) {
        let mut sum = 0f32;
        let mut n = 0usize;
        for x in frames {
            sum += x;
            n += 1;
            if n < self.channels {
                continue;
            }
            let mono = sum / self.channels as f32;
            sum = 0.0;
            n = 0;
            self.lp += self.alpha * (mono - self.lp);
            let x = self.lp;
            // prev liegt bei 0, x bei 1; Ausgaben bei t, t + step, …
            while self.t <= 1.0 {
                let v = self.prev + (x - self.prev) * self.t as f32;
                out.push((v.clamp(-1.0, 1.0) * i16::MAX as f32) as i16);
                self.t += self.step;
            }
            self.t -= 1.0;
            self.prev = x;
        }
    }
}

#[cfg(target_os = "macos")]
mod imp {
    use super::{Buffer, Downmix};
    use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
    use cpal::{SampleFormat, SizedSample};

    pub fn open(buffer: Buffer) -> Result<cpal::Stream, String> {
        let host = cpal::default_host();
        let device = host.default_output_device().ok_or("No sound output device found.")?;
        // cpal nimmt bei Geräten mit Eingang deren Mikrofon statt des Ausgangs auf (z. B. USB-Headset als ein Gerät).
        if device.supports_input() {
            return Err("System audio can't be recorded from this output device (it is also a microphone, e.g. a USB headset). Switch the sound output to another device to include the call.".into());
        }
        let config = device.default_output_config().map_err(|e| format!("System audio: {e}"))?;
        let rate = config.sample_rate();
        let channels = config.channels();
        let stream_config: cpal::StreamConfig = config.config();
        let stream = match config.sample_format() {
            SampleFormat::F32 => build::<f32>(&device, stream_config, rate, channels, buffer),
            SampleFormat::I16 => build::<i16>(&device, stream_config, rate, channels, buffer),
            SampleFormat::I32 => build::<i32>(&device, stream_config, rate, channels, buffer),
            other => Err(format!("System audio: unsupported sample format {other:?}.")),
        }?;
        stream.play().map_err(|e| format!("System audio: {e}"))?;
        Ok(stream)
    }

    fn build<T>(device: &cpal::Device, config: cpal::StreamConfig, rate: u32, channels: u16, buffer: Buffer) -> Result<cpal::Stream, String>
    where
        T: SizedSample,
        f32: cpal::FromSample<T>,
    {
        let mut mix = Downmix::new(rate, channels);
        let mut scratch: Vec<i16> = Vec::with_capacity(4096);
        device
            .build_input_stream::<T, _, _>(
                config,
                move |data: &[T], _| {
                    scratch.clear();
                    mix.push(data.iter().map(|s| s.to_sample::<f32>()), &mut scratch);
                    if let Ok(mut b) = buffer.lock() {
                        // Höchstens ~10 Minuten puffern, falls niemand mehr abholt.
                        if b.len() < super::RATE as usize * 600 {
                            b.extend_from_slice(&scratch);
                        }
                    }
                },
                |e| eprintln!("system audio: {e}"),
                None,
            )
            .map_err(|e| format!("System audio: {e}"))
    }
}

#[cfg(not(target_os = "macos"))]
mod imp {
    use super::Buffer;
    pub struct Stream;
    pub fn open(_buffer: Buffer) -> Result<Stream, String> {
        Err("System audio is only available in the Mac app.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn downmix_halves_stereo_and_resamples_to_16k() {
        let mut d = Downmix::new(48_000, 2);
        let mut out = Vec::new();
        // eine Sekunde Stereo-Stille → 16 000 Samples
        d.push(std::iter::repeat(0.0).take(48_000 * 2), &mut out);
        assert!((out.len() as i64 - 16_000).abs() <= 1, "{}", out.len());
        assert!(out.iter().all(|&s| s == 0));
    }

    #[test]
    fn downmix_keeps_a_steady_level() {
        let mut d = Downmix::new(44_100, 1);
        let mut out = Vec::new();
        d.push(std::iter::repeat(0.5).take(44_100), &mut out);
        assert!((out.len() as i64 - 16_000).abs() <= 1);
        let last = *out.last().unwrap() as f32 / i16::MAX as f32;
        assert!((last - 0.5).abs() < 0.01, "{last}");
    }
}
