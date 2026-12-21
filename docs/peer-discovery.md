# Find a paired listener on a private LAN

Use [peer setup](peer-setup.md) to exchange certificates, check fingerprints and create the group first. Discovery only locates a listener the owner already trusts. A device that joins the Wi-Fi receives no workspace access.

1. Choose one listener. Set `discover` to `true` on it and give it the private IPv4 address of its LAN interface as `host`. Keep its configured TCP port. If DHCP changes the address, update that listener's configuration and restart it.
2. Set `discover` to `true` on connecting devices, omit `host` and use the same port. The setup helper accepts `--discover`. With folder mode no discovery service is required.
3. Allow IPv4 multicast on the trusted LAN to 239.255.71.90 UDP port 47935, unicast replies, and direct TCP connections to the chosen listener port. Keep those ports private. Confirm activity with a test page and the server's peer sync counters.
4. For a VPN, guest Wi-Fi with client isolation or a network without multicast, remove `discover` on all machines and give connectors a fixed private address. Restart after changing the settings.

The connector sends a fresh random challenge with an authentication tag on private IPv4 interfaces and loopback. Multicast has a hop limit of one. Discovery messages contain no names, device IDs, workspace contents, public certificates or keys. Local observers can see addresses and timing. The listener answers only authenticated requests. The reply must match the challenge and its source address. The recipient uses the source IP for 15 seconds and always verifies the pinned certificate over mutual TLS. The configured port, roster and primary remain unchanged. If discovery fails, the server retries on its normal replication interval. No other device takes over automatic jobs.
