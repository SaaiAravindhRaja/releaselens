# Fly Hack-mas: entry foundations

Official-source briefing, checked 26 December 2026. This is deliberately a
planning document: no Fly account, Sprite, connector, deployment, or credential
has been created or used.

## Decision in one sentence

Build one sharply scoped personal agent that **actually runs on a Fly Sprite**
and makes a useful request through **at least one Sprites connector**; show that
end-to-end flow in a short demo, then submit its code, demo, and description.
Those two technical conditions are mandatory; everything else about the product
is open. [Hack-mas rules](https://fly.io/hackmas/)

## Entry contract: exact current rules

- **Window and deadline.** Hack-mas runs Saturday 26 December 2026 through
  Friday 1 January 2027. Submit *before midnight PST* on Friday 1 January;
  treat 23:59 PST as the practical cut-off rather than relying on a grace
  period. [Official event page](https://fly.io/hackmas/)
- **What qualifies.** The project must be built during Hack-mas, be a personal
  agent that runs on Fly.io Sprites, and use at least one Sprites connector.
  A Fly account is required; any AI building tools are permitted; the project
  must follow the Fly.io Terms of Service. [Rules and guidelines](https://fly.io/hackmas/)
- **One entrant, one entry.** The rules say developers everywhere may submit
  one entry; the FAQ repeats that everyone may submit only one. The event also
  publishes a sanctions/export-control exclusion list, including Russia,
  Belarus, Cuba, Iran, North Korea, Syria, Venezuela, listed Ukrainian regions,
  and other named jurisdictions. Verify eligibility against the complete
  official list before investing in the build. [Rules and eligibility FAQ](https://fly.io/hackmas/)
- **Required submission material.** Starting 26 December, submit a link to
  the code, a demo, and one or two sentences describing the agent. The
  published workflow also asks entrants to post a short demo on X, Bluesky,
  LinkedIn, or Reddit and tag `@flydotio`. A video can earn stated “bonus
  points,” but Fly says it does not affect the score. [Submission instructions](https://fly.io/hackmas/)
- **Announcement timing.** Judges announce prizes by email daily during
  4–7 January 2027. The page does not publish a weighted judging rubric, so do
  not invent one; make the utility and connector use plainly verifiable.
  [Rules and FAQ](https://fly.io/hackmas/)

### Daily partner mechanic and prizes

Fly says a new featured partner and challenge are introduced every day, starting
26 December. Its published partner list is Box, Pinecone, Deepgram, and WorkOS;
using “today’s partner” is suggested, not stated as a separate mandatory rule.
There is no full day-to-partner schedule on the event page, so check that page
each day rather than designing around an assumed order. [Partner mechanic](https://fly.io/hackmas/)

| Published prize | Current wording |
| --- | --- |
| Grand Prize | US$2,500 |
| Second Place | US$1,500 |
| Ugliest Sweater Award | US$1,000 for the most deliberately tacky interface, design, or concept |
| Box partner prize | US$1,500 |
| Pinecone partner prize | Apple AirPods Pro 3 |
| WorkOS partner prize | M5Stack StopWatch |
| Deepgram partner prize | Acceptance into the Deepgram Startup Program |
| Other recognition | Limited-edition stickers for the top 100; special-challenge winners get credits and more |

These are the prizes currently published; Fly explicitly says more judging-partner
prizes are coming. [Official prize list](https://fly.io/hackmas/)

## The required technical model

### Sprite: where the agent must live

Sprites 2 is the current product: a persistent, hardware-isolated Linux microVM
that sleeps when idle and wakes on a command, request, or schedule. Its default
durable root disk preserves files, installed software, and data across sleeps;
checkpoints can be restored or forked. That persistent agent environment—not a
local process or a Fly Machine alone—is what satisfies the hackathon’s “runs on
a Sprite” condition. [Sprites overview](https://docs.fly.io/sprites/) · [Sprites 2 overview](https://docs.fly.io/sprites/sprites-2/overview)

Fly’s current agent-ready guidance distinguishes the roles: use a Sprite for a
personal agent, MCP server, untrusted/generated code, or remote development;
use Fly Machines for a conventional production application. For this contest,
start with a Sprite. A Machine can be an additional production surface only if
needed, but it cannot replace the required Sprite-resident agent. [Current `agent-ready.md`](https://fly.io/agent-ready.md)

### Connector: how the agent must reach a service

A connector is an organization-held credential plus a gateway. The Sprite calls
the gateway without an `Authorization` header; Fly identifies the calling Sprite
and injects the provider credential. The raw secret stays in Fly’s control plane,
not in the Sprite, which is the security property the entry should demonstrate.
[Connector architecture](https://fly.io/connectors/) · [Call pattern](https://docs.fly.io/sprites/sprites-2/connectors)

Connectors are default-deny: grant a specific Sprite (by name prefix or label)
and restrict allowed request paths where possible. OAuth connections are set up
through the dashboard, and API-key connections are saved there; merely opening a
setup link does **not** grant the Sprite access. After setup, test from the
Sprite with the gateway URL returned by discovery—never copy a provider key into
the environment or repository. [Access and setup rules](https://docs.fly.io/sprites/sprites-2/connectors) · [Scoping model](https://fly.io/connectors/)

Inside the Sprite, the reliable decision tree is:

```text
sprite-env connectors find <provider-or-host>
connected  → call connector.gateway_base_url / connector.usage_snippet
restricted → ask the org admin to review the returned access reason/manage URL
available  → have the org admin complete the returned setup flow and policy
none       → use an approved Custom API connector or choose another provider
```

The official result meanings and `sprite-env connectors list` are documented
here: [find and use connectors](https://docs.fly.io/sprites/sprites-2/connectors).
For Sprites 2, the in-Sprite gateway list endpoint is
`http://sprite.internal/v1/gateway/list`; old Sprites 1 gateway URLs return
`404`. [Sprites 2 connector migration note](https://docs.fly.io/sprites/sprites-2/connectors)

### Connector availability: choose late, verify early

The organization’s **Sprites → Connectors** dashboard is the source of truth:
provider availability varies by organization during rollout. The official
catalog currently shows, among others, GitHub (OAuth), Box (OAuth), OpenAI and
Anthropic (BYOK), Deepgram and Pinecone (BYOK), OpenRouter (BYOK or managed
where enabled), Slack (OAuth), S3-compatible storage, and a Custom API connector
for a token-authenticated HTTP API. This makes Box, Deepgram, and Pinecone
particularly plausible daily-partner choices, but none should be promised until
`find` reports `connected` for the actual Sprite. [Official connector catalog](https://fly.io/sprites/ecosystem/) · [OpenRouter availability caveat](https://fly.io/sprites/ecosystem/) · [Custom API entry](https://fly.io/sprites/ecosystem/)

Connector use avoids storing credentials in the Sprite; it does **not** make the
upstream service free. For example, Fly’s Hack-mas page says to bring a model
subscription, and a managed OpenRouter connection requires prepaid credits
where enabled. [Hack-mas environment note](https://fly.io/hackmas/) · [OpenRouter setup](https://fly.io/sprites/ecosystem/)

## Current setup and deploy path

This is the smallest compliant path from Fly’s current guidance. Commands are a
future execution plan only—not commands run for this research.

1. **Use the current CLI and authenticated account.** Check `fly sprites --help`;
   upgrade `flyctl` if `sprites` is unknown. `fly auth login` requires browser
   approval by the account holder. [Agent-ready Sprite setup](https://fly.io/agent-ready.md)
2. **Create the named working environment and enter it.** The documented path is
   `fly sprites create --skip-console <project-name>`, then
   `fly sprites use <project-name>` and `fly sprites exec -- ...`. Pass `-o
   <org-slug>` consistently if not using the default organization. [Agent-ready Sprite creation](https://fly.io/agent-ready.md)
3. **Build and test in that Sprite.** Keep the actual agent process, connector
   client, test artifacts, and demo state there. Take a checkpoint before a
   risky change; restores replace the Sprite filesystem. [Checkpoints](https://fly.io/agent-ready.md)
4. **Connect the chosen service at the org level, grant only this Sprite, then
   test a real least-privilege action through the gateway.** `connected` is the
   acceptance condition for the contest integration, not merely a dashboard
   screenshot or a configured key. [Connector workflow](https://docs.fly.io/sprites/sprites-2/connectors)
5. **Expose a demo only if needed.** Register the long-running HTTP process,
   listening on `0.0.0.0` at the registered port—for example:

   ```sh
   sprite-env service register http --port 8080 --protocol http -- <start-command>
   ```

   The default Sprite URL is private to the organization. Make it public only
   deliberately (`fly sprites config update -o <org> <sprite> --url-auth public`)
   and add application authentication if sensitive functions are exposed.
   [Current Sprite quickstart](https://docs.fly.io/sprites/quickstart) · [Public service behavior](https://docs.fly.io/sprites/concepts/services)
6. **Share and submit.** Prefer a reproducible code repository, a concise demo
   video, and a live public URL only when it can safely stay up. The submission
   itself still needs code, demo, and description before the deadline. [Hack-mas submission requirements](https://fly.io/hackmas/)

## Personal/free-plan limits and realistic cost envelope

Fly promotes hackathon compute via its Free plan, but the durable plan details
are still usage-based. Do not describe the entry as “free forever.”

- A new account starts with US$1 credit without a card; after a card is added,
  the Free plan includes US$5/month usage. The initial welcome credit lasts up
  to seven days. [Free-plan terms](https://fly.io/agent-ready.md) · [Pricing overview](https://docs.fly.io/about/pricing)
- A Free-plan organization can have **three Sprites total**, running or stopped,
  and create at most **10/minute**. Default Sprite capacity is 8 CPUs, 8 GB RAM,
  and 100 GB disk; Sprites 2 is currently Virginia (`iad`) only. [Sprites 2
  limits](https://docs.fly.io/sprites/sprites-2/overview)
- Sprites bill per second while awake. Published rates are US$0.0385/CPU-hour,
  US$0.021875/GB-hour of memory, US$0.50/GiB-month hot storage, and
  US$0.02/GiB-month cold storage. [Sprites 2 pricing](https://docs.fly.io/sprites/sprites-2/overview)
- At the documented 8-CPU/8-GB default, an always-awake Sprite is roughly
  **US$0.483/hour** for CPU + memory
  (`8 × 0.0385 + 8 × 0.021875`), before storage. That is roughly **10.35 awake
  hours** for US$5 or **2.07 awake hours** for US$1. A one-hour recorded demo is
  about US$0.48 of compute; this is a calculation from Fly’s published rates,
  not a Fly price quote.
- The default idle timeout is 30 seconds. A sleeping Sprite incurs storage only,
  so keep auto-sleep on for the hackathon and reserve an always-on demo only for
  a short review window. [Sleep and billing behavior](https://docs.fly.io/sprites/)
- Model/API consumption remains a separate provider cost or subscription even
  when its key is protected by a connector. Budget it explicitly and cap costly
  tools/retries. [Hack-mas model requirement](https://fly.io/hackmas/) ·
  [Connector billing example](https://fly.io/sprites/ecosystem/)

## Implementation and deployment constraints worth designing around

- **Region and compliance:** Sprites 2 runs only in `iad` and is not yet covered
  by Fly’s SOC 2 report or EU data-processing terms. Do not place regulated or
  location-sensitive personal data there without a separate assessment.
  [Sprites 2 overview](https://docs.fly.io/sprites/sprites-2/overview)
- **Request bounds:** connector request bodies cap at 32 MB. Sprite URLs accept
  up to a 100 MB request body, 5 GiB response, and 100 seconds to first byte.
  Design long work as an async job/status flow rather than one slow web request.
  [Current platform limits](https://docs.fly.io/sprites/sprites-2/overview)
- **Public means public:** only HTTP services can be public; Fly does not sign
  callers in at a public URL. Enforce auth/authorization in the application and
  do not expose a raw control shell, connector test endpoint, or stateful admin
  tool in the demo. [Service URL security](https://docs.fly.io/sprites/concepts/services)
- **Egress is open by default:** a Sprite without network-policy rules can reach
  the public internet. When the build is stable, use a host-enforced allow-list
  for the package registry, model/API provider, and other necessary hosts—but
  remember an egress policy limits destination, not data that an allowed service
  can accept. [Egress policy guide](https://docs.fly.io/sprites/sprites-2/egress-policies)
- **Version/API boundary:** if calling the Sprites 2 HTTP API directly, send
  `Sprites-Api-Version: 2026-12-01`; `flyctl` 0.5.34+ is required for the
  current connector commands. [Sprites 2 API version](https://docs.fly.io/sprites/sprites-2/overview) · [Connector CLI requirement](https://docs.fly.io/sprites/sprites-2/connectors)

## Launch-readiness checklist

### Entry validity

- [ ] Project was started during the 26 Dec–1 Jan Hack-mas window.
- [ ] One entrant/one entry and eligibility/Terms-of-Service check completed.
- [ ] Agent executes on the named Sprite, not solely locally or on a Machine.
- [ ] A connector call performs a meaningful product action through its Fly
      gateway; `sprite-env connectors find <provider>` returns `connected`.
- [ ] No provider credential is in source control, environment files, logs, or
      prompt text; connector access/path scope is least privilege.

### Product and operations

- [ ] Happy path, bad input, provider failure, and connector-denied paths tested.
- [ ] Long tasks return progress/status rather than depending on one request
      beyond the 100-second first-byte limit.
- [ ] Checkpoint taken before launch changes; spend/model usage bounded; auto-sleep
      remains enabled unless an explicitly timed demo needs otherwise.
- [ ] If a public Sprite URL is used, it has app-level protection for any
      sensitive action and no exposed administrative endpoint.
- [ ] README explains the architecture, the actual connector, setup requirements,
      local-vs-Sprite behavior, and exact demo steps.

### Submission

- [ ] Code link works from an incognito browser; demo link works without a
      private account unless the demo explicitly explains access.
- [ ] Demo visibly proves: user trigger → Sprite-resident agent → connector-backed
      action → useful result, plus a one-sentence value proposition.
- [ ] Social post with a short demo is ready for X, Bluesky, LinkedIn, or Reddit
      and tags `@flydotio`.
- [ ] Submission form includes code, demo, and one-to-two-sentence description,
      and is sent well before midnight PST on 1 January.

## Primary sources

- [Fly Hack-mas 2026](https://fly.io/hackmas/)
- [Fly `agent-ready.md`](https://fly.io/agent-ready.md)
- [Sprites overview](https://docs.fly.io/sprites/)
- [Sprites 2 overview, limits, and pricing](https://docs.fly.io/sprites/sprites-2/overview)
- [Sprites 2 quickstart and public-service setup](https://docs.fly.io/sprites/quickstart)
- [Find and use connectors](https://docs.fly.io/sprites/sprites-2/connectors)
- [Connector ecosystem/catalog](https://fly.io/sprites/ecosystem/)
- [Connector architecture and access scoping](https://fly.io/connectors/)
- [Public per-service URLs](https://docs.fly.io/sprites/concepts/services)
- [Sprites egress policies](https://docs.fly.io/sprites/sprites-2/egress-policies)
- [Fly resource pricing](https://docs.fly.io/about/pricing)
