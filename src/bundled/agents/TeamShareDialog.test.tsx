// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type {
  Agent,
  Agents,
  RegisteredAgentType,
  Team,
} from "../../features/agents/service";
import { readTeamSnapshot } from "../../features/agents/team-share";
import type { RelaySession } from "../../features/relay/session";
import { ToastProvider } from "../../shared/design-system/ui/Toast";
import { TeamShareDialog } from "./TeamShareDialog";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// jsdom has no object URLs.
URL.createObjectURL ??= () => "blob:team";
URL.revokeObjectURL ??= () => {};

const viewer = "f".repeat(64);
const agent = (
  name: string,
  n: number,
  change: Partial<Agent> = {},
): Agent => ({
  key: String(n).repeat(64),
  pubkey: String(n).repeat(64),
  name,
  type: "test/echo",
  owner: viewer,
  relay: "wss://relay.example",
  place: "here",
  config: { instructions: `${name} reviews.` },
  attention: {},
  skipped: {},
  timers: {},
  attentionEnabled: true,
  ...change,
});
const echo = {
  key: "test/echo",
  title: "Echo",
  carry: ({ instructions }: { instructions: string }) => ({ instructions }),
  exportShared: () => ({ runtime: "echo", model: "echo-1" }),
} as unknown as RegisteredAgentType;

function share(saved: Agent[], change: Partial<Team> = {}) {
  const snapshot = { agents: saved };
  const types = [echo];
  const agents = {
    subscribe: () => () => {},
    snapshot: () => snapshot,
    types: () => types,
  } as unknown as Agents;
  const upload = vi.fn(async (file: File) => ({ name: file.name }));
  const send = vi.fn((..._: unknown[]) => "sent");
  const channels = {
    channels: [
      {
        id: "d".repeat(36),
        name: "design",
        channelType: "stream",
        members: [viewer],
      },
    ],
  };
  const session = {
    viewer,
    scope: `https://relay.example ${viewer}`,
    outbox: {
      ready: async () => {},
      snapshot: () => [],
      acknowledge: async () => {},
    },
    attachments: { upload },
    messages: { send },
    directMessages: {
      available: true,
      people: async () => ({ people: [], hasMore: false }),
      delivered: async () => {},
    },
    channels: { list: () => channels, subscribeList: () => () => {} },
    media: (url: string) => url,
    profiles: { snapshot: () => new Map(), subscribe: () => () => {} },
  } as unknown as RelaySession;
  const team: Team = {
    id: "crew",
    name: "Night Shift",
    instructions: "Ada leads.",
    members: saved.map(({ pubkey }) => pubkey),
    ...change,
  };
  render(
    <TeamShareDialog
      team={team}
      agents={agents}
      session={session}
      onClose={() => {}}
    />,
    { wrapper: ToastProvider },
  );
  return { upload, send };
}
const channel = () => screen.findByRole("button", { name: /design/ });

it("sends a card holding the team and its agents to a channel", async () => {
  const user = userEvent.setup();
  const { upload, send } = share([agent("Ada", 1), agent("Bo", 2)]);
  await user.click(await channel());
  await user.click(screen.getByRole("button", { name: "Send to 1" }));
  expect(await screen.findByText(/^Sent Night Shift to/)).toBeInTheDocument();
  expect(send).toHaveBeenCalledOnce();
  const file = upload.mock.calls[0]?.[0] as File;
  expect(file.name).toBe("Night-Shift.team.png");
  // jsdom can't draw the card, which still holds the setup.
  expect(await readTeamSnapshot(file)).toMatchObject({
    name: "Night Shift",
    instructions: "Ada leads.",
    members: [
      { name: "Ada", instructions: "Ada reviews." },
      { name: "Bo", instructions: "Bo reviews." },
    ],
  });
});

it("names each agent it leaves out and why, and exports the rest", async () => {
  const user = userEvent.setup();
  const blobs: Blob[] = [];
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
    blobs.push(blob as Blob);
    return "blob:team";
  });
  const names: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    names.push(this.download);
  });
  const saved = [
    agent("Ada", 1),
    agent("Bo", 2, { config: { instructions: "password: hunter2hunter2" } }),
    agent("Cy", 3, { place: "elsewhere" }),
    agent("Di", 4, { place: "hosted", unfinished: true }),
  ];
  share(saved, {
    members: [...saved.map(({ pubkey }) => pubkey), "9".repeat(64)],
  });
  expect(screen.getByText(/^Includes Ada\./)).toBeInTheDocument();
  expect(screen.getByText(/^Bo is left out\..*credential/)).toBeInTheDocument();
  expect(
    screen.getByText("Cy is left out. It runs on another device."),
  ).toBeInTheDocument();
  expect(
    screen.getByText("Di is left out. Its setup isn’t finished."),
  ).toBeInTheDocument();
  expect(screen.getByText(/^1 agent isn’t set up/)).toBeInTheDocument();

  await user.click(
    screen.getByRole("button", { name: "Choose an export format" }),
  );
  await user.click(
    await screen.findByRole("menuitemradio", { name: "JSON file" }),
  );
  await user.click(
    screen.getByRole("button", { name: "Export Night Shift as a JSON file" }),
  );
  expect(await screen.findByText("Saved Night Shift.")).toBeInTheDocument();
  expect(names).toEqual(["Night-Shift.team.json"]);
  const text = (await blobs[0]?.text()) ?? "";
  expect((await readTeamSnapshot(new Blob([text]))).members).toMatchObject([
    { name: "Ada" },
  ]);
  expect(text).not.toContain("hunter2");
});

it.each([
  [
    "has a credential",
    { instructions: "password: hunter2hunter2" },
    /credential/,
  ],
  ["has no agents to share", { members: [] }, /no agents that can be shared/],
])("can't be sent or exported when the team %s", async (_, change, reason) => {
  share([agent("Ada", 1)], change);
  const alert = screen.getByRole("alert");
  expect(alert).toHaveTextContent("Night Shift can’t be shared.");
  expect(alert).toHaveTextContent(reason);
  expect(
    screen.getByRole("button", { name: "Export Night Shift as a team card" }),
  ).toBeDisabled();
  expect(await channel()).toBeDisabled();
});
