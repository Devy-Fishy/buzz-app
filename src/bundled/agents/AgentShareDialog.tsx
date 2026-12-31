// Share an agent: send or export it, or list it in its community's Marketplace.
import { useEffect, useRef, useState } from "react";
import {
  catalogContent,
  catalogHead,
  isShared,
  publishShare,
  shareable,
  snapshotJson,
  snapshotPng,
} from "../../features/agents/agent-share";
import { snapshotAttention } from "../../features/agents/snapshot-attention";
import type { Agent, RegisteredAgentType } from "../../features/agents/service";
import { cardModel, drawShareCard } from "../../features/agents/share-card";
import { agentCardColor } from "../../features/agents/agent-card-color";
import {
  type SharedAgent,
  sharedAgents,
} from "../../features/agents/shared-agents";
import type { EventData } from "../../features/relay/events";
import type { RelaySession } from "../../features/relay/session";
import { bundledPoster } from "../../features/agents/avatar-packs";
import { Button } from "../../shared/design-system/ui/Button";
import { SettingsGroup } from "../../shared/design-system/ui/SettingsGroup";
import { SwitchPreferenceRow } from "../../shared/design-system/ui/SwitchPreferenceRow";
import { useToastNotification } from "../../shared/design-system/ui/Toast";
import { ARTWORK_MS, loadPicture, message, ShareDialog } from "./ShareDialog";

/** The model the agent runs, as its harness names it, including the default
 * it runs when none is chosen; its summary when the harness can't say. */
async function modelOf(agent: Agent, type: RegisteredAgentType | undefined) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const found = await Promise.race([
      type?.models?.(agent),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), ARTWORK_MS);
      }),
    ]);
    const label = found?.models.find(
      (model) => model.id === found.current,
    )?.label;
    if (label) return label;
  } catch {
    // Its summary stands in.
  } finally {
    clearTimeout(timer);
  }
  try {
    return type?.summary?.(agent) ?? "";
  } catch {
    return "";
  }
}

/** The agent's card as PNG bytes. A picture whose origin keeps the card from
 * being read back gives way to the agent's initial; a card that can't be
 * drawn at all leaves the snapshot without artwork. */
async function cardArt(
  agent: Agent,
  type: RegisteredAgentType | undefined,
  session: RelaySession,
) {
  const [picture, model] = await Promise.all([
    loadPicture(agent.picture, session),
    modelOf(agent, type),
  ]);
  const harness = type?.title ?? "";
  const accentColor = agentCardColor(agent.pubkey, picture);
  for (const art of picture ? [picture, undefined] : [undefined]) {
    try {
      const card = await drawShareCard({
        name: agent.name,
        harness,
        model: cardModel(harness, model),
        picture: art,
        accentColor,
      });
      return {
        bytes: new Uint8Array(await card.arrayBuffer()),
        accentColor,
        portrait:
          art && agent.picture ? bundledPoster(agent.picture) : undefined,
      };
    } catch {
      // Try without the picture, then give up.
    }
  }
  return undefined;
}

export function AgentShareDialog({
  agent,
  type,
  session,
  onViewListing,
  onClose,
}: {
  agent: Agent;
  type: RegisteredAgentType | undefined;
  session: RelaySession;
  /** Opens the agent as the Marketplace lists it. */
  onViewListing?: ((agent: SharedAgent) => void) | undefined;
  onClose(): void;
}) {
  const notify = useToastNotification();
  // `null` while the catalog is read; `undefined` once read with no head.
  const [head, setHead] = useState<EventData | undefined | null>(null);
  const [pending, setPending] = useState<"done" | "update">();
  // What the switch asks for; Done publishes or removes it.
  const [wanted, setWanted] = useState<boolean>();
  // The listing being published or removed, while the relay answers.
  const [listing, setListing] = useState<boolean>();
  const [failure, setFailure] = useState("");
  // The read failed; clearing it reads again.
  const [unread, setUnread] = useState(false);
  const attempt = useRef<AbortController>(null);
  useEffect(() => {
    if (unread) return;
    const controller = new AbortController();
    attempt.current = controller;
    catalogHead(session, agent.owner, agent.pubkey, controller.signal).then(
      setHead,
      () => !controller.signal.aborted && setUnread(true),
    );
    return () => controller.abort();
  }, [session, agent.owner, agent.pubkey, unread]);
  // A share is a copy: edits reach the Marketplace only when it is updated.
  let definition: ReturnType<typeof shareable> | undefined;
  let refused = "";
  try {
    definition = shareable(agent, type);
  } catch (reason) {
    refused = message(reason);
  }
  const current = definition && catalogContent(definition);
  const listed = isShared(head ?? undefined);
  const stale = !!head && listed && current !== head.content;
  /** Publishes or removes the listing; says whether the relay confirmed it. */
  const share = async (shared: boolean, via: "done" | "update") => {
    const signal = attempt.current?.signal;
    if (head === null || pending || !signal) return false;
    setPending(via);
    setListing(shared);
    setFailure("");
    let reason = "Try again.";
    let content: string | undefined;
    try {
      // Removing keeps what was shared, so it never depends on the agent
      // still being shareable.
      content =
        !shared && head ? head.content : catalogContent(shareable(agent, type));
      await publishShare(session, agent.pubkey, content, shared, head, signal);
    } catch (error) {
      reason = message(error);
    }
    // An accepted publish can still lose to a newer head, and an unanswered
    // one may still have landed, so the relay says which head won. Until it
    // answers, the last head it confirmed stands.
    const next = await catalogHead(
      session,
      agent.owner,
      agent.pubkey,
      signal,
    ).catch(() => head);
    setPending(undefined);
    setListing(undefined);
    if (signal.aborted) return false;
    setHead(next);
    // An update to a listed agent leaves it listed whatever happened, so a
    // publish has landed only when the winning head is what it sent.
    if (
      shared ? isShared(next) && next?.content === content : !isShared(next)
    ) {
      const listed = shared ? sharedAgents(next ? [next] : [])[0] : undefined;
      notify(
        shared
          ? `Published ${agent.name} to the Marketplace.`
          : `Removed ${agent.name} from the Marketplace.`,
        "success",
        listed && onViewListing
          ? { label: "View", onClick: () => onViewListing(listed) }
          : undefined,
      );
      return true;
    }
    // The switch keeps what was asked for, so Done tries again.
    setFailure(
      `Couldn’t ${shared ? "publish" : "remove"} ${agent.name}. ${reason}`,
    );
    return false;
  };
  const finish = async () => {
    if (wanted === undefined || wanted === listed) return onClose();
    if (await share(wanted, "done")) onClose();
  };
  return (
    <ShareDialog
      noun="agent"
      name={agent.name}
      source={`agent-share:${agent.pubkey}`}
      content={current}
      artKey={agent.picture}
      file={
        definition && {
          png: (artwork) => snapshotPng(definition, artwork),
          // Only an exported JSON file carries the agent's attention: a card
          // sent to people or a channel shares the agent, not what wakes it.
          json: () =>
            new Blob(
              [snapshotJson(definition, snapshotAttention(agent.attention))],
              { type: "application/json" },
            ),
        }
      }
      art={() => cardArt(agent, type, session)}
      refused={refused}
      session={session}
      done={{
        run: () => void finish(),
        loading: pending === "done",
        busy: !!pending,
      }}
      onClose={onClose}
    >
      {(busy) => (
        <div className="grid gap-2">
          <SettingsGroup>
            <SwitchPreferenceRow
              label={
                listed ? "Published to Marketplace" : "Publish to Marketplace"
              }
              description={
                unread
                  ? "Couldn’t check the Marketplace."
                  : head === null
                    ? "Checking the Marketplace…"
                    : listing !== undefined
                      ? listing
                        ? "Publishing…"
                        : "Removing…"
                      : stale
                        ? "Your latest changes aren’t in the Marketplace yet."
                        : "Anyone in this community can add a copy, instructions included. Memories and chats stay with you."
              }
              checked={listing ?? wanted ?? listed}
              disabled={
                head === null ||
                unread ||
                busy ||
                !!pending ||
                (!listed && !definition)
              }
              onCheckedChange={(on) => {
                setWanted(on);
                setFailure("");
              }}
            />
          </SettingsGroup>
          {failure && (
            <p role="alert" className="m-0 text-body-sm text-danger">
              {failure}
            </p>
          )}
          {unread && (
            <Button size="sm" onClick={() => setUnread(false)}>
              Try again
            </Button>
          )}
          {stale && (wanted ?? listed) && (
            <Button
              size="sm"
              loading={pending === "update"}
              disabled={busy || !!pending || !definition}
              onClick={() => void share(true, "update")}
            >
              Update Marketplace
            </Button>
          )}
        </div>
      )}
    </ShareDialog>
  );
}
