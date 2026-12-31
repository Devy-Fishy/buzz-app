// A team listed in the Marketplace, opened beside it: who shared it, and all
// its agents would follow, with one action to add it.
import { useRef, useState } from "react";
import { agentAvatars } from "../../features/agents/avatar-packs";
import type {
  Agents,
  RegisteredAgentType,
  Team,
} from "../../features/agents/service";
import { ProfileBackdrop } from "../../features/profiles/ProfileBackdrop";
import hero from "../../features/profiles/ProfileHero.module.css";
import { useAvatarPreview } from "../../features/profiles/use-avatar-preview";
import { Button } from "../../shared/design-system/ui/Button";
import { InlineHeader } from "../../shared/design-system/ui/Header";
import { PreferenceRow } from "../../shared/design-system/ui/PreferenceRow";
import { SettingsGroup } from "../../shared/design-system/ui/SettingsGroup";
import {
  Sharer,
  SharedInstructions,
  type SharedTeamSelection,
} from "./AgentBrowse";
import { TeamCrew } from "./AgentCard";
import pageStyles from "./AgentsPage.module.css";
import { TeamImportDialog } from "./TeamImportDialog";

export function SharedTeamPanel({
  selection: { listing, session, community },
  agents,
  types,
  onImported,
  openSettings,
}: {
  selection: SharedTeamSelection;
  agents: Agents;
  /** The types an import can be, which run on this computer. */
  types: readonly RegisteredAgentType[];
  onImported(team: Team): void;
  openSettings?: ((section: string) => void) | undefined;
}) {
  const { owner, team } = listing;
  const [adding, setAdding] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const lead = team.members[0]?.picture;
  const pack = agentAvatars.find((item) => item.url === lead);
  const picture = useAvatarPreview(
    pack ? "" : (lead ?? ""),
    community,
    "small",
  );
  const backdrop = pack?.preview ?? picture;
  return (
    <div className={pageStyles.detailsScroll}>
      <section
        className={`${hero.hero} ${hero.panelHero}`}
        aria-label={`${team.name} identity`}
      >
        <ProfileBackdrop src={backdrop} />
        <TeamCrew
          members={team.members.map((member) => ({ ...member, community }))}
        />
        <h2 className="m-0 text-heading text-center break-words">
          {team.name}
        </h2>
        <div className={hero.actions}>
          <Button
            ref={trigger}
            variant={backdrop ? "glass" : "subtle"}
            size="sm"
            shape="control"
            onClick={() => setAdding(true)}
          >
            Add team
          </Button>
        </div>
      </section>
      <section>
        <InlineHeader title="About" />
        <SettingsGroup>
          <PreferenceRow
            title="Shared by"
            trailing={
              <Sharer pubkey={owner} session={session} community={community} />
            }
          />
          <PreferenceRow title="Agents" trailing={team.members.length} />
        </SettingsGroup>
      </section>
      <SharedInstructions title="Team instructions" value={team.instructions} />
      {team.members.map((member, index) => (
        <SharedInstructions
          // biome-ignore lint/suspicious/noArrayIndexKey: agents may share names; order is stable.
          key={index}
          title={member.name}
          subtitle={member.model || undefined}
          value={member.instructions}
        />
      ))}
      {adding && (
        <TeamImportDialog
          shared={team}
          agents={agents}
          types={types}
          onImported={onImported}
          openSettings={openSettings}
          onClose={() => setAdding(false)}
          finalFocus={trigger}
        />
      )}
    </div>
  );
}
