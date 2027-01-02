// Design-Kit: die Based-Wrapper um Astryx (@based/ui/astryx) im Theme „Based Default“ auf einen Blick – Vorlage für
// andere Bereiche und Grundlage der Screenshots web-astryx-kit-*.png. Erreichbar über Settings → Diagnostics.
import { Badge } from "@astryxdesign/core/Badge";
import { Card } from "@astryxdesign/core/Card";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Heading, Text } from "@astryxdesign/core/Text";
import { BasedAgentMark, BasedEditableText, BasedPropertyRow, BasedTokenField, type BasedTokenItem, BasedQuickPicker, BasedEmbed, BasedMoment, BasedStepMark, BasedWorkRow, BasedDetailPanel, BasedListRow, BasedMenuOption, BasedPageHeader, BasedTableCell, BasedTableGrid, BasedTableRow, BasedToolbar, BasedActionStrip, BasedApproval, BasedApprovalText, BasedAsk, BasedButton, BasedCheck, BasedChip, BasedChoiceRow, BasedConfirm, BasedDialog, BasedEmpty, BasedField, BasedFieldList, BasedGroupHead, BasedHints, BasedIconButton, BasedKeys, BasedLinkRow, BasedNavRow, BasedMediaPlayer, BasedMenu, BasedObjectLink, BasedPicker, BasedPopover, BasedRecordingBar, BasedRowEntry, BasedSelectionPanel, BasedSheet, BasedSwitcher, BasedTabs, BasedTextArea, BasedToast, BasedToken, BasedInlineForm, BasedInlineName, BasedAskField, BasedPhoneRow, BasedJumpCard, BasedFaces, BasedPresence, BasedReviewCard, BasedOfferCard, BasedOfferGrid, BasedShapePicture, type BasedDeskTone, type BasedShape } from "@based/ui/astryx";
import { EmptyDesk } from "../Desk.js";
import { LinkRows } from "./parts.js";
import { ThemeChoice } from "./ThemeChoice.js";
import { PriorityIcon, ProgressCircle, StatusCircle } from "@based/ui";
import { Suspense, useState } from "react";
import { sidePart } from "../../shell/part.js";
import type { ChatPart } from "@based/brain";
import { Icon } from "../../icons.js";
import { libraryHints } from "../../shell/listHints.js";
import { ModelNotice } from "../../components/ModelState.js";
import { useIsPhone } from "../../phone/usePhoneLayout.js";

// Schritt-Zeile des Chats: nachgeladen, damit die Einstellungen den Chat nicht mitziehen.
const StepRow = sidePart("Steps", () => import("../../chat/ChatMessages.js").then((m) => m.StepRow));
const step = (id: string, toolName: string, extra: Partial<ChatPart>): ChatPart =>
  ({ id, kind: "tool", text: "", toolName, detail: "", status: "done", provisional: false, ...extra });
const KIT_STEPS = [
  { id: "s1", label: "Read inbox", parts: ["a", "b", "c"].map((id) => step(id, "mail_list", {})) },
  { id: "s2", label: "Create page", parts: [step("d", "create_page", { detail: "Garden notes", output: "Created page “Garden notes” (id: 00000000-0000-4000-8000-000000000001)" })] },
  { id: "s3", label: "Run command", parts: [step("e", "ls", { detail: "ls -la /srv/app", input: { kind: "execute" }, status: "failed", output: "Permission denied" })] },
];

const KIT_PEOPLE: BasedTokenItem[] = [
  { id: "katherine@example.org", label: "Katherine Johnson", auxiliaryData: { detail: "katherine@example.org" } },
  { id: "hedy@example.org", label: "Hedy Lamarr", auxiliaryData: { detail: "hedy@example.org" } },
  { id: "margaret@example.org", label: "Margaret Hamilton", auxiliaryData: { detail: "margaret@example.org" } },
];

const OFFERS: [BasedShape, BasedDeskTone][] = [["board", "sky"], ["table", "sun"], ["list", "mint"], ["calendar", "peach"], ["timeline", "lilac"], ["gallery", "sky"], ["page", "sun"]];

/** Nimmt beim Aufgehen den Fokus, steht im Kit deshalb erst nach einem Klick da. */
function SelectionPanelSample() {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return <div className="kit-selection">
    <BasedButton label="Panel at a selection" onClick={() => setOpen(true)} />
    {open ? <BasedSelectionPanel label="Sample" note="Reads as" text={{ label: "Recognized text", value: "Call Ana at 9" }} step="done" at={{ left: "50%", top: "calc(var(--control-md) + var(--space-2))" }} onClose={close} testID="kit-selection-panel"
      actions={<><BasedButton label="Convert to text" onClick={close} /><BasedButton label="Keep drawing" variant="ghost" onClick={close} /></>} /> : null}
  </div>;
}

export function AstryxKit() {
  const [offer, setOffer] = useState<BasedShape>("board");
  const phone = useIsPhone();
  const [people, setPeople] = useState<BasedTokenItem[]>([KIT_PEOPLE[0]!]);
  const [choice, setChoice] = useState("Researcher");
  const [groupOpen, setGroupOpen] = useState(true);
  const [dialog, setDialog] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [asking, setAsking] = useState(false);
  const [name, setName] = useState("Lecture notes");
  const [draft, setDraft] = useState("");
  const rename = () => { setDraft(name); setDialog(true); };
  const save = () => { if (draft.trim()) { setName(draft.trim()); setDialog(false); } };
  const [url, setURL] = useState("based.example");
  const [pinned, setPinned] = useState(true);
  const [picked, setPicked] = useState("nothing yet");
  const [option, setOption] = useState(0);
  const [tab, setTab] = useState("notes");
  const [chip, setChip] = useState(true);
  const [more, setMore] = useState(false);
  const [view, setView] = useState("pages");
  const [type, setType] = useState("all");
  const [notes, setNotes] = useState("Cite every source.");
  const [member, setMember] = useState(true);
  const [sheet, setSheet] = useState(false);
  const [toast, setToast] = useState(false);
  const [kitTheme, setKitTheme] = useState<"light" | "dark" | "system">("light");
  return (
    <VStack gap={6} className="kit" data-testid="astryx-kit">
      <VStack gap={1}>
        <Heading level={1}>Design kit</Heading>
        <Text type="supporting" color="secondary" display="block">Based wrappers around Astryx. Import them from @based/ui/astryx.</Text>
      </VStack>

      <VStack gap={2}>
        <Heading level={2}>Buttons</Heading>
        <Card>
          <HStack gap={2} wrap="wrap" vAlign="center">
            <BasedButton label="Ask" variant="primary" />
            <BasedButton label="Export…" />
            <BasedButton label="Cancel" variant="ghost" />
            <BasedButton label="Delete" variant="danger" />
            <BasedButton label="Disabled" disabled />
            <BasedButton label="Small" />
            <BasedIconButton label="Close" tooltip="Close (Esc)" icon={<Icon name="close" size={16} />} />
            <BasedIconButton label="Add to Favorites" pressed={false} icon={<Icon name="star" size={16} />} />
            <Badge label="3" />
          </HStack>
        </Card>
      </VStack>

      <VStack gap={2}>
        <Heading level={2}>Status</Heading>
        <Card>
          <VStack gap={3}>
          <HStack gap={4} wrap="wrap" vAlign="center">
            {([["open", "Open"], ["running", "In progress"], ["needs", "Needs you"], ["done", "Done"], ["failed", "Failed"], ["stopped", "Stopped"]] as const).map(([state, word]) =>
              <HStack key={state} gap={2} vAlign="center"><StatusCircle state={state} /><Text>{word}</Text></HStack>)}
            <HStack gap={2} vAlign="center"><ProgressCircle part={0.25} /><Text>1 of 4</Text></HStack>
          </HStack>
          <HStack gap={4} wrap="wrap" vAlign="center">
            {([["urgent", "Urgent"], ["high", "High"], ["medium", "Medium"], ["low", "Low"]] as const).map(([level, word]) =>
              <HStack key={level} gap={2} vAlign="center"><PriorityIcon level={level} /><Text>{word}</Text></HStack>)}
          </HStack>
          </VStack>
        </Card>
      </VStack>

      <VStack gap={2}>
        <Heading level={2}>Form fields</Heading>
        <Card>
          <VStack gap={4}>
            <BasedField label="Page name" value={name} onChange={setName} hint="Shown in the sidebar" />
            <BasedRowEntry onAdd={setPicked} />
            <BasedField label="Server URL" type="url" value={url} onChange={setURL} error={/^https?:\/\//.test(url) ? "" : "The address must start with https://"} />
            <BasedField label="Token" type="password" value="secret" onChange={() => undefined} disabled />
            <BasedTokenField label="Recipients" value={people} onChange={setPeople} placeholder="Name or address"
              search={(q) => KIT_PEOPLE.filter((p) => (p.label + " " + p.id).toLowerCase().includes(q.toLowerCase()))}
              parse={(text) => (/^\S+@\S+\.\S+$/.test(text.trim()) ? [{ id: text.trim(), label: text.trim() }] : [])} />
            <BasedTextArea label="Instructions" value={notes} onChange={setNotes} rows={3} hint="How this agent should work" />
            <BasedCheck label="Researcher" description="finds and checks sources" checked={member} onChange={setMember} />
            <BasedCheck label="Writer" checked={false} onChange={() => undefined} disabled />
          </VStack>
        </Card>
      </VStack>

      <VStack gap={2}>
        <Heading level={2}>Page properties</Heading>
        <Card>
          <BasedPropertyRow label="Status"><BasedMenu label="Active" variant="ghost" items={[{ label: "Active", disabled: true }, { label: "Paused" }, { label: "Done" }]} /></BasedPropertyRow>
          <BasedPropertyRow label="Progress"><span>3 of 8 tasks done</span></BasedPropertyRow>
          <BasedPropertyRow label="Budget"><BasedEditableText label="Budget" value="" empty="No limit" onEdit={() => undefined} mark={<Icon name="edit" size={16} />} /></BasedPropertyRow>
        </Card>
      </VStack>

      <VStack gap={2}>
        <Heading level={2}>Menu, popover, dialog</Heading>
        <Card>
          <VStack gap={3}>
            <HStack gap={2} wrap="wrap" vAlign="center">
              <BasedQuickPicker label="Model" title="ChatGPT · Standard" value="standard" scope="Design kit"
                options={[{ id: "standard", label: "ChatGPT · Standard", detail: "Subscription", group: pinned ? "Favorites" : "Models", favorite: pinned }]}
                onFavorite={() => setPinned(!pinned)} onChange={setPicked} />
              <BasedMenu label="Workspace menu, Studio" title="Studio" variant="ghost"
                items={[{ label: "Add a device", onSelect: () => setPicked("Add a device") }, { label: "Settings", onSelect: () => setPicked("Settings") }]} />
              <BasedMenu
                label="Page menu"
                items={[
                  { label: "Rename", onSelect: () => setPicked("Rename") },
                  { label: "Duplicate", description: "Copies the page and its sub-pages", onSelect: () => setPicked("Duplicate") },
                  {},
                  { label: "Move to Trash", danger: true, onSelect: () => setPicked("Move to Trash") },
                ]}
              />
              <BasedPopover label="About the marker" trigger={<BasedButton label="Popover" />} width={280}>
                <Text type="body" display="block">The marker means one thing: an agent wrote or changed this. It is never a button colour.</Text>
              </BasedPopover>
              <SelectionPanelSample />
              <BasedButton label="Open dialog" onClick={rename} />
              <BasedButton label="Confirm…" variant="danger" onClick={() => setConfirm(true)} />
              {asking ? <BasedAsk label="Delete forever" onConfirm={() => setAsking(false)} onCancel={() => setAsking(false)} />
                : <BasedButton label="Ask in place…" variant="ghost" onClick={() => setAsking(true)} />}
            </HStack>
            <Text type="supporting" color="secondary" display="block" data-testid="kit-picked">Last menu choice: {picked}</Text>
          </VStack>
        </Card>
      </VStack>

      {/* Element-System (docs/design/elements.md): Umschalter, Filter, Seitenblatt, Hinweis */}
      <VStack gap={2}>
        <Heading level={2}>Switcher, picker, sheet, toast</Heading>
        <Card>
          <VStack gap={3}>
            <HStack gap={2} wrap="wrap" vAlign="center">
              <BasedSwitcher label="Library view" testID="kit-switcher" value={view} onChange={setView}
                items={[{ id: "pages", label: "Pages" }, { id: "graph", label: "Graph" }, { id: "meetings", label: "Meetings" }]} />
              <BasedPicker label="Type" testID="kit-picker" value={type} onChange={setType} defaultValue="all"
                options={[{ id: "all", label: "All types" }, { id: "pages", label: "Pages" }, { id: "databases", label: "Databases" }]} />
              <BasedField label="Search" labelHidden type="search" placeholder="Search" value="" onChange={() => undefined} />
            </HStack>
            <HStack gap={2} wrap="wrap" vAlign="center">
              <BasedButton label="Open sheet" onClick={() => setSheet(true)} />
              <BasedButton label="Show toast" onClick={() => setToast(true)} />
            </HStack>
          </VStack>
        </Card>
      </VStack>

      {/* Vorlagen (28.12.2026): Karte zum Auswählen mit Bild, sieben Zeichnungen, fünf Töne */}
      <VStack gap={2}>
        <Heading level={2}>Offer cards</Heading>
        <Card>
          <BasedOfferGrid label="Offer cards">
            {OFFERS.map(([shape, tone]) => <BasedOfferCard key={shape} title={shape[0]!.toUpperCase() + shape.slice(1)} description="A picture, a name and one sentence" selected={offer === shape}
              picture={<BasedShapePicture shape={shape} tone={tone} />} onClick={() => setOffer(shape)} />)}
          </BasedOfferGrid>
        </Card>
      </VStack>

      <VStack gap={2}>
        <Heading level={2}>Tabs and tokens</Heading>
        <Card>
          <VStack gap={3}>
            <BasedTabs label="Meeting" value={tab} onChange={setTab} tabs={[{ id: "summary", label: "Summary" }, { id: "notes", label: "Notes" }, { id: "transcript", label: "Transcript" }]} />
            <HStack gap={2} wrap="wrap" vAlign="center">
              <BasedObjectLink href="#home" label="Home" />
              <BasedToken label="Agenda: release" onRemove={() => setPicked("Removed token")} />
              <BasedToken label="Ada" color="blue" onClick={() => setPicked("Ada")} />
              <BasedToken label="1:05" mono onClick={() => setPicked("1:05")} description="Play from here" />
              <BasedToken label="0:00" mono disabled />
            </HStack>
            <HStack gap={2} wrap="wrap" vAlign="center">
              <BasedChip label="Title only" pressed={chip} onChange={setChip} />
              <BasedChip label="In this page" pressed={!chip} onChange={(on) => setChip(!on)} tooltip="Only this page and its sub-pages" />
              <BasedChip label="Shared only" pressed={false} onChange={() => undefined} disabled />
            </HStack>
            {/* Tastenkürzel in der Schreibweise des Tastatur-Registers (shell/keymap.ts) */}
            <BasedNavRow label="Runs" count={2} current onClick={() => setPicked("Runs")} />
            <BasedNavRow label={more ? "Less" : "More"} expanded={more} end={<Icon name="chevron" size={16} />} onClick={() => setMore(!more)} />
            <BasedLinkRow label="Older results" meta="Inbox" icon={<Icon name="inbox" size={16} />} onClick={() => setPicked("Inbox")} />
            {/* Einstellungen (25. 12. 2026): Wegzeile und Wahl mit Vorschau */}
            <LinkRows label="Settings links" links={[
              { id: "kit-sync", icon: "sync", label: "Sync & server", value: "Synced", onOpen: () => setPicked("Sync & server") },
              { id: "kit-model", icon: "model", label: "Choose a model", hint: "Chat and agents need one.", onOpen: () => setPicked("Choose a model") },
            ]} />
            <ThemeChoice value={kitTheme} onChange={setKitTheme} />
            <BasedActionStrip label="Recent"><BasedButton label="Packing list" variant="ghost" onClick={() => setPicked("Packing list")} /><BasedButton label="Reading list" variant="ghost" onClick={() => setPicked("Reading list")} /></BasedActionStrip>
            <HStack gap={4} wrap="wrap" vAlign="center" data-testid="kit-keys">
              <BasedKeys keys="Mod+K" />
              <BasedKeys keys="Mod+Shift+/" />
              <BasedKeys keys="Tab / Shift+Tab" />
              <BasedKeys keys="Arrows" />
              <BasedButton label="New agent" variant="primary" keys="N" />
              <BasedButton label="Mark done" keys="E" />
            </HStack>
            <BasedHints testID="kit-hints" hints={[{ keys: "J / K", label: "move" }, { keys: "Enter", label: "open" }, { keys: "E", label: "done" }, { keys: "Z", label: "undo" }]} />
            <BasedHints testID="kit-library-hints" hints={libraryHints} />
            {/* Arbeit im Überblick: Projektzeile mit Schritt, Punkte im Verlauf, eingebettete Karte (Home) */}
            <BasedApproval text={<BasedApprovalText title="Draft the launch post" detail="Writer needs one answer" onOpen={() => setPicked("Draft the launch post")} />}
              onAnswer={() => undefined} action={<BasedButton label="Answer" onClick={() => setPicked("Draft the launch post")} />} />
            <BasedWorkRow title="Website relaunch" detail="Ship before January" mark={<Icon name="folder" size={16} />} status="Working" state="running" progress={{ done: 2, total: 4 }} people={["Writer", "Researcher"]} time="6m"
              toggle={{ open: groupOpen, icon: <Icon name="chevron" size={16} />, onToggle: () => setGroupOpen((o) => !o) }} onClick={() => setPicked("Website relaunch")} />
            <BasedWorkRow child title="Draft the launch post" mark={<BasedStepMark state="needs" />} status="Needs you" state="needs" people={["Writer"]} time="2m" onClick={() => setPicked("Draft the launch post")} />
            <ol className="stage-moments">
              <BasedMoment state="done" title="You asked" time="09:42" />
              <BasedMoment state="running" title="Compare pricing" who="Researcher" time="09:43" />
            </ol>
            <BasedEmbed icon={<Icon name="ask" size={16} />} title="One question" tone="needs"><Text>Which project is this for?</Text></BasedEmbed>
            {/* Schritte im Chat: zusammengefasst, mit „Open“, gescheitert (elements.md „Schritte im Chat“) */}
            <Suspense fallback={null}><div className="chat-steps" role="list" aria-label="Steps" data-testid="kit-steps">
              {KIT_STEPS.map((g) => <StepRow key={g.id} group={g} approval={undefined} onAnswer={() => undefined} undo={undefined} />)}
            </div></Suspense>
            <ModelNotice context="assignment" onSetup={() => setPicked("Set up a model")} />
            {/* Leerzustand: Icon-Kachel, Titel, ein Satz, nächster Schritt mit Tastenkappe */}
            <BasedEmpty testID="kit-empty-figure" figure={<EmptyDesk area="library" />} title="Nothing here yet" description="Only where an area is really empty. Never for a search without a match." />
            <BasedEmpty testID="kit-empty" icon={<Icon name="library" />} title="Nothing here yet" description="Pages, databases and rows you create show up here."
              action={{ label: "New page", keys: "Mod+N", onClick: () => setPicked("New page") }} />
          </VStack>
        </Card>

        <Heading level={2}>Columns</Heading>
        <VStack gap={2} data-testid="kit-columns">
          <BasedChoiceRow as="div" title="Researcher" detail="Working · 3 min" tone="active" count={2} selected={choice === "Researcher"} onSelect={() => setChoice("Researcher")} />
          <BasedChoiceRow as="div" title="Main agent" detail="Needs you" tone="danger" count={1} selected={choice === "Main agent"} onSelect={() => setChoice("Main agent")} />
          <BasedGroupHead label="Needs you" count={1} tone="danger" open={groupOpen} onToggle={() => setGroupOpen(!groupOpen)} />
        </VStack>

        <Heading level={2}>Work list</Heading>
        <VStack gap={2} data-testid="kit-work">
          <BasedPageHeader path="Library / " title={name} primary={{ label: "Rename", onClick: rename }} />
          <BasedToolbar label="Reading tools">
            <BasedButton label="History" onClick={() => setSheet(true)} />
          </BasedToolbar>
          <BasedListRow title={name} owner="Ada" state="In review" meta="Today"
            actions={<BasedButton label="Open" keys="Enter" variant="ghost" onClick={() => setSheet(true)} />} />
          <BasedDetailPanel title={<Heading level={3}>{name}</Heading>} fields={
            <BasedTableGrid staticTable aria-label="Reading properties">
              <BasedTableRow className="based-tools"><BasedTableCell staticTable>Owner</BasedTableCell><BasedTableCell staticTable>Ada</BasedTableCell></BasedTableRow>
            </BasedTableGrid>
          } />
        </VStack>

        {/* BSD-447: Wiedergabe für Video- und Audio-Blöcke (statt der Browser-Steuerleiste) */}
        <Heading level={2}>Editor menu</Heading>
        <div role="listbox" aria-label="Editor menu" tabIndex={0} className="bx2-slash" aria-activedescendant={"kit-option-" + option}
          onKeyDown={e => {
            if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); setOption(1 - option); }
            if (e.key === "Enter") { e.preventDefault(); if (option) setSheet(true); else rename(); }
          }}>
          {["Rename", "History"].map((label, i) => <BasedMenuOption key={label} id={"kit-option-" + i} className="bx2-menu-item"
            title={label} index={i} selected={option === i} onHover={setOption} onClick={i ? () => setSheet(true) : rename}>
            <span className="bx2-menu-text">{label}</span>
          </BasedMenuOption>)}
        </div>
        <Heading level={2}>List above a text field</Heading>
        <div className="kit-field-list">
          <BasedFieldList label="Kit commands" testID="kit-field-list" active={0} onPick={() => undefined}
            items={[{ id: "new", title: "/new", description: "Start a new chat" }, { id: "rename", title: "/rename", hint: "title", description: "Rename this chat" }, { id: "packing", title: "/packing-list", description: "Write a packing list", kind: "Skill" }]} />
        </div>
        <Heading level={2}>Fill in on the page</Heading>
        <BasedInlineForm title="New routine" subtitle="Takes the place of the list. Escape closes it." onClose={() => undefined} testID="kit-inline-form"
          actions={<><BasedButton label="Cancel" variant="ghost" /><BasedButton label="Create routine" /></>}>
          <BasedField label="Name" value={draft} onChange={setDraft} />
          <BasedTextArea label="What to do" value="" onChange={() => undefined} rows={2} />
        </BasedInlineForm>
        <BasedInlineName label="Name in a row" value="Launch plan.pdf" select={11} onSave={() => undefined} onClose={() => undefined} testID="kit-inline-name" />
        <Heading level={2}>Main agent</Heading>
        <HStack gap={2}>{(["home", "page", "mail", "calendar", "tasks", "think", "ask", "done"] as const).map(shape =>
          <BasedAgentMark key={shape} shape={shape} working={shape === "think"} />)}</HStack>
        <Heading level={2}>Media</Heading>
        <Card>
          <BasedMediaPlayer src={SILENCE} kind="audio" label="Two seconds of silence.wav" testID="kit-media" />
          <BasedRecordingBar testID="kit-recording" label="Recording" time="0:22" action={<BasedButton variant="primary" label="Stop" icon={<Icon name="stop" />} onClick={() => undefined} />} />
        </Card>
        <Heading level={2}>Jump back in</Heading>
        <div className="based-jump-row" data-testid="kit-jump">
          <BasedJumpCard tone="sun" title="Garden party" end="now" icon={<Icon name="page" size={20} />} onClick={() => undefined} />
          <BasedJumpCard tone="sky" title="Reading list" end="2 h" icon={<Icon name="database" size={20} />} onClick={() => undefined} />
        </div>
        <BasedFaces names={["Writer", "Researcher"]} />
        <BasedPresence peers={[{ id: "1", name: "Mira", tone: "lilac", show: () => undefined }, { id: "2", name: "iPhone", tone: "mint", show: () => undefined }, { id: "3", name: "Mac", tone: "sun" }, { id: "4", name: "Noor", tone: "peach" }, { id: "5", name: "Jonas", tone: "sky" }]} />
        {/* Nur am Telefon: dort gibt es Leiste, Freigabekarte und Karten (elements.md, „Telefon“). */}
        {phone ? <>
          <Heading level={2}>Phone</Heading>
          <BasedReviewCard testID="kit-review" who="Researcher" action="wants to send an email" title="Send the issue to 240 readers"
            fields={[{ label: "To", value: "readers@example.org" }]} body="The new calendar is live." onAnswer={() => undefined} />
          <BasedAskField label="Ask Based…" onClick={() => undefined} />
          <HStack gap={2}><BasedJumpCard title="Launch plan" end="Now" icon={<Icon name="page" size={20} />} onClick={() => undefined} /></HStack>
          <BasedPhoneRow title="Review the landing page copy" end="Today" onCheck={() => undefined} onClick={() => undefined} />
        </> : null}
      </VStack>

      <BasedDialog
        open={dialog}
        onClose={() => setDialog(false)}
        title="Rename page"
        subtitle="The link to this page stays the same."
        form onSubmit={save}
        actions={<>
          <BasedButton label="Cancel" variant="ghost" onClick={() => setDialog(false)} />
          <BasedButton label="Rename" keys="Mod+Enter" variant="primary" disabled={!draft.trim()} onClick={save} />
        </>}
      >
        <BasedField label="Page name" value={draft} onChange={setDraft} />
      </BasedDialog>
      <BasedSheet open={sheet} onClose={() => setSheet(false)} title="Page history" subtitle="Versions of this page" testID="kit-sheet">
        <Text type="body" display="block">A sheet opens at the right edge and closes with Escape.</Text>
      </BasedSheet>
      <BasedToast open={toast} onClose={() => setToast(false)} testID="kit-toast" action={<BasedButton label="Undo" variant="ghost" onClick={() => setToast(false)} />}>
        Page moved to Trash
      </BasedToast>
      <BasedConfirm open={confirm} onClose={() => setConfirm(false)} title="Empty the Trash?" description="3 pages will be deleted for good. This can't be undone." actionLabel="Empty Trash" onConfirm={() => undefined} />
    </VStack>
  );
}

/** Zwei Sekunden Stille als WAV (8 kHz, 8 bit, mono) – damit der Player im Kit etwas zum Abspielen hat. */
const SILENCE = (() => {
  const n = 16000, b = new Uint8Array(44 + n), v = new DataView(b.buffer);
  const w = (o: number, t: string) => { for (let i = 0; i < t.length; i++) b[o + i] = t.charCodeAt(i); };
  w(0, "RIFF"); v.setUint32(4, 36 + n, true); w(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); w(36, "data"); v.setUint32(40, n, true);
  b.fill(128, 44);
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return "data:audio/wav;base64," + btoa(s);
})();
