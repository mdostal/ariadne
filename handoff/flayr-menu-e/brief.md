# flayr: build the shorter menu as a sample

## What to build

A finished-looking sample of flayr with a shorter menu and seven calmer pages, for Don to click through and react to. Two things come out of this run:

1. **A design artifact** Don can open in a browser with no login: the whole new shell and the key pages, clickable, in light and dark, desktop and phone, with invented content.
2. **A draft pull request on flayr**, on a side branch off `development`, where the same design runs on the real app behind a switch that is off by default. It is a sample. It does not get merged.

The design is option E from the menu review: seven main entries plus Settings and Community & help, down from 22. Every feature stays. A check called `ariadne parity` proves that, feature by feature, and it is the gate for calling this done.

Read these first, in this order:

- The menu review, with all six menus clickable: [flayr menu options](https://claude.ai/artifact/VSxjroEPASEEVmD89BHie9). Its "Where everything goes" table has today's place and the new place of all 119 parts.
- The Insights redesign this run also builds, option E "Split": [options](https://insights-review-8515b6e1b4.vercel.app/options/) and [feature map](https://insights-review-8515b6e1b4.vercel.app/map/).
- In the flayr repo: `CLAUDE.md`, `apps/dashboard/AGENTS.md`, `docs/CODEX-PUSH-AND-PR.md`, `.claude/rules/`.

## Rules that do not bend

- **Nothing is lost.** Every button, field, page, choice and server call stays reachable in the new menu. If a control seems useless, keep it and list it for Don. Moving one into a "..." menu or a closed section is fine; hiding it is not.
- **The switch is off by default.** Nobody on production or the shared dev site sees any change.
- **No backend change.** No Convex schema, function or toggle changes, no new environment variables, no new API routes. `npx convex dev` and `npx convex deploy` are not run at all: a hand push to the shared dev backend breaks its service tokens until the next build (flayr `CLAUDE.md`).
- **No real writes.** Dev and production share one Zernio workspace, so a post, message, ad or connection made from a dev checkout reaches real accounts. Look at pages; do not press anything that publishes, sends, pays, connects or deletes.
- **Invented content only** in the artifact, the pull request and every screenshot that leaves the laptop. The brand is "Beta Bakery", a neighbourhood bakery. No real customer, account name, email, follower count or photo. Screenshots of a signed-in account stay on the laptop.
- **Old addresses keep working.** No route is deleted or renamed. New pages may be added.
- **Do not touch** `basic-nav.allowlist.txt`, its test, or the `nav.basic-navigate` list. That list is the approved Basic menu for the current design, and it stays in force for everyone without the switch.
- **Do not merge, and do not send anything to Don.** Leave the draft pull request, the artifact and a short message ready to send.
- Four known bugs are listed at the end. Do not fix them here, and do not copy them into new components.

## Set up

Use a fresh worktree, as flayr's `CLAUDE.md` asks, and a checkout of Ariadne beside it.

```bash
# flayr: side branch off development
git -C <flayr checkout> fetch origin development
git -C <flayr checkout> worktree add ../flayr-menu-e -b sample/menu-e origin/development
cd ../flayr-menu-e && CI=true pnpm install --frozen-lockfile
git rev-parse origin/development        # write this down: it is BASE

# Ariadne: the parity check and the score forecast (Node 22.5 or newer)
git clone https://github.com/mdostal/ariadne.git ../ariadne-parity
cd ../ariadne-parity && git checkout handoff/flayr-menu-e && npm ci
```

That branch has the tools and, in `handoff/flayr-menu-e/`, the data files this brief uses. Commit nothing there.

`menu-e.json` is the menu as data. `groups.json` only adds the menu place to each feature in the parity report; if you cannot get it, leave out `--map` and go on. Do not read `groups.json` into your context, it is 700 KB.

Then make the baseline **before changing anything**:

```bash
cd ../ariadne-parity
npx tsx src/cli.ts parity register --src ../flayr-menu-e --app apps/dashboard \
  --name flayr --map handoff/flayr-menu-e/groups.json --out ../flayr-register.json
npx tsx src/cli.ts parity check --register ../flayr-register.json --src ../flayr-menu-e --md ../parity-base.md
```

The second command must say `PASS`. At commit `4eaadfd57` the register holds 16,318 features on 343 pages; a newer `development` gives a slightly different number. Keep `flayr-register.json` out of the flayr repo.

Commit identity matters: Vercel refuses a deploy whose author is not on the team. Follow `docs/CODEX-PUSH-AND-PR.md` and run `scripts/check-git-identity.sh HEAD` before each push. Never author as `Nova36`.

## The menu

Desktop, 1024 px and wider. A 256 px sidebar, as today.

- **Level 1** is the nine entries. Seven at the top, Settings and Community & help at the bottom, apart from the rest.
- **Level 2** opens under the entry you are in, indented, one group at a time. Nothing else is expanded. Picking another entry closes the first.
- **Level 3** is never in the sidebar. It is a tab row or a short link list at the top of the page it belongs to.
- **It fits.** At 1440 by 900, with the longest group open (Inbox, eight entries), all nine entries are visible without scrolling. Today five of them fall below the edge. Use 40 px rows for level 1 and 32 px for level 2; the plan, credits and progress chip share one 48 px row at the bottom.
- **Where you are** is always marked: the level 1 entry, and the level 2 entry if there is one. One place marks one entry. Work this out from the address and its `?tab=`, in one table, with a test.
- **Counts** stay: new leads, items to approve, community actions. A count on a level 2 entry also shows as a dot on its closed level 1 entry.
- **Locks** stay: plan gates, feature toggles and rollout keys behave exactly as they do today, with the same upgrade message. Reuse `GatedNavLink` and its inputs. A locked entry is visible and says which plan opens it.

Phone, under 768 px. The full-screen menu stays (`SidebarFrame`). It lists the nine entries; tapping one slides to its level 2 list with a back button and an "Open Publish" row at the top. Every target is at least 44 px high. The account controls stay at the bottom.

**Basic and Advanced.** Keep the switch. In Basic the top entries are Home, Create, Publish, Insights and Brand, plus Settings and Community & help. Advanced adds Promote and Inbox. This matches the ruling in `nav-config.ts` ("basic view should have basically like 5 top level"). Social accounts are inside Settings in both modes, because the ruling of 12 December says Basic needs them. Inside pages, what is Basic and what is Advanced does not change.

**Go to anything.** Cmd or Ctrl+K, and a search button at the top of the sidebar, open a search over all 127 entries. It also finds old names: typing "Pending" offers Needs approval, "Embers" offers Credits, "Studio" offers Create, "Growth" offers Auto-replies. `menu-e.json` has what each entry was called. Arrow keys, Enter and Escape work, and it says so when nothing matches.

**A line that explains the move.** Under an entry that changed its name, show "was Pending" for the first five visits, stored in the browser. One small line, no tour.

### Where each entry leads

This is the whole menu. "Opens today at" is the address that already does the job; keep it. Entries with no address are groups: they need a small page that lists what is in them.


#### Home

| Entry | Opens today at | What it is today |
|---|---|---|
| **Home** | `/home`, `/home?setup=<start/brand/drafts/kit/connect/post/confirm>`, `/onboard` and 2 more | Home: what to do next; First-time setup; Old dashboard cards (streak, level, weekly challenge) |

#### Create

| Entry | Opens today at | What it is today |
|---|---|---|
| **Create** | `/studio` | Studio hub |
| ↳ Ask flayr (chat) | `/chat`, `/create/chat`, `/create/chat?entry=product-post` and 3 more | Chat with flayr |
| ↳ ↳ Past chats | `/sessions`, `/library?tab=sessions`, `/library?tab=sessions&filter=archived` and 1 more | Past chats |
| ↳ Post | `/create/post`, `/create/post?guide=first-post` | Make a post |
| ↳ ↳ Carousel | `/create/carousel` | Make a carousel |
| ↳ ↳ Story | `/create/story` | Make a story |
| ↳ ↳ From a template | `/library?tab=templates`, `/studio/templates`, `/templates` and 2 more | Post templates |
| ↳ ↳ From a format | `/brand?tab=formats`, `/library/formats` | Formats: reusable shapes for text posts |
| ↳ Video | `/studio/video`, `/studio/video/record`, `/studio/video/upload` and 3 more | Record and edit video |
| ↳ ↳ Record or upload | `/studio/video`, `/studio/video/record`, `/studio/video/upload` and 3 more | Record and edit video |
| ↳ ↳ AI clip | `/compose` | Make an AI video clip |
| ↳ ↳ Text video | `/video-creator` | Text video in five steps |
| ↳ ↳ Shot list | `/video-creator/shots`, `/video-creator/shots/[id]` | Shot lists |
| ↳ ↳ Short clips from a long video | `/library?tab=opus`, `/studio/clip` | Cut clips from a long video |
| ↳ ↳ Join recordings | `/studio/video/takes`, `/studio/video/takes/[id]` | Join takes |
| ↳ ↳ Series | `/library/series`, `/library/series?id=` | Series |
| ↳ ↳ Video templates | `/library?tab=hyperframes`, `/studio/video/templates`, `/studio/video/templates/record-room` and 3 more | Video templates |
| ↳ Voices and characters | *group, list page* |   |
| ↳ ↳ Voice clones and speech | `/voice`, `/voices`, `/voice/train?clone=<id>&line=<text>` and 1 more | Voice studio and voice clones |
| ↳ ↳ Record a voice-over | `/studio/booth?contentId=<id>` | Voice-over booth |
| ↳ ↳ Characters | `/character`, `/character/new`, `/character/<id>/setup?step=concept/look/voice/personality/motion/keyframes/library/test/activate` and 3 more | Characters |
| ↳ Ideas | *group, list page* |   |
| ↳ ↳ Opening lines (Hook Studio) | `/create/chat?entry=hook-studio`, `/studio/hook-studio`, `/studio/hook-studio?tab=start` and 3 more | Hook Studio |
| ↳ ↳ Hashtags | `/create/hashtags` | Hashtag generator |
| ↳ ↳ Storyboard (image set) | `/create/chat?entry=storyboard` | Storyboard |
| ↳ ↳ Mix variations | `/create/mixer`, `/create/mixer?run=<id>&tab=results` | Mixer: combine variations |
| ↳ ↳ Swipe decks | `/library/decks`, `/library/decks/[deckId]` | Swipe decks: sort ideas and drafts |
| ↳ ↳ Break down a video | `/studio/video/teardown` | Teardown Studio: study a video |
| ↳ ↳ Import a side project | `/create/brag` | Import a side project |
| ↳ ↳ Check my profile | `/studio/profile-check` | Profile check |
| ↳ Library | `/library`, `/assets`, `/media` and 2 more | Generated images and videos |
| ↳ ↳ Uploads | `/library?tab=uploaded`, `/library?tab=uploaded&upload=1` | Uploaded files |
| ↳ ↳ Stock | `/library?tab=stock`, `/content/stock-media` | Stock photos and video |
| ↳ ↳ Music | `/library/music` | Music |
| ↳ ↳ Screen packs | `/library/screen-packs` | Screen packs |
| ↳ ↳ (opening an item) | `/content/<id>`, `/content/[id]`, `/content/[id]#content-results` and 3 more | One post or video: details and tools |

#### Publish

| Entry | Opens today at | What it is today |
|---|---|---|
| **Publish** | `/schedule`, `/schedule?scope=<all/personal/client:id>`, `/schedule?tab=calendar` and 3 more | Calendar of posts |
| ↳ Calendar | `/schedule`, `/schedule?scope=<all/personal/client:id>`, `/schedule?tab=calendar` and 3 more | Calendar of posts |
| ↳ ↳ Upcoming list | `/schedule?tab=upcoming`, `/schedule?tab=upcoming&review=<state>`, `/schedule?tab=upcoming&mode=log` | Upcoming and published list |
| ↳ ↳ Reminders | `/schedule?tab=reminders` | Reminders to post by hand |
| ↳ ↳ Failed posts | `/schedule?tab=failed`, `/schedule?tab=failed&post=<id>`, `/schedule?tab=failed&retry=<id>` | Failed posts and posting health |
| ↳ Needs approval | `/dashboard/approvals`, `/dashboard/approval-jobs`, `/dashboard/approval-jobs/<id>` and 3 more | Approve or reject posts |
| ↳ ↳ Campaign videos | `/video-review/[brandId]/[campaign]` | Video review page |
| ↳ Drafts | `/publish`, `/publish?tab=calendar`, `/publish?contentId=<id>` and 3 more | Check and send one post |
| ↳ All posts | `/content`, `/publish?tab=content&intent=publish` | All posts, any status |
| ↳ ↳ Post is live | `/publish/live/{postId}`, `/publish/live/<postId>` | Post is live page |
| ↳ Queues | `/schedule/queue`, `/schedule?tab=queues`, `/schedule?tab=queues&queue=<id>` and 2 more | Posting queues |
| ↳ Posting rules | *group, list page* |   |
| ↳ ↳ Posting times | `/brand?tab=posting-times` | Best posting times |
| ↳ ↳ Who approves posts | `/brand?tab=post-review`, `/settings/approvals` | Who must approve posts |
| ↳ ↳ Defaults for each network | `/brand?tab=voice-defaults` | Defaults per platform |
| ↳ ↳ Automatic first comment | `/brand?tab=first-comment` | Automatic first comment |
| ↳ ↳ Comments and reshares after posting | `/brand?tab=share-automations` | Comments and reshares after a post goes live |
| ↳ ↳ Watermark | `/brand?tab=watermark`, `/settings/account` | Watermark |
| ↳ ↳ Credit lines | `/brand?tab=credits` | Credit lines on posts |

#### Promote

| Entry | Opens today at | What it is today |
|---|---|---|
| **Promote** | `/campaigns`, `/campaigns?create=1`, `/campaigns/new` and 3 more | Campaigns |
| ↳ Campaigns | `/campaigns`, `/campaigns?create=1`, `/campaigns/new` and 3 more | Campaigns |
| ↳ ↳ Build a campaign | `/create/campaign`, `/create/campaign?more=1`, `/create/campaign?libraryItems=<ids>` and 3 more | Build a campaign |
| ↳ ↳ Review a campaign | `/campaigns/[id]/review`, `/campaigns/[id]/review?look=weeks/sections/sets`, `/campaigns/[id]/review?look=weeks` and 2 more | Review a campaign's posts |
| ↳ ↳ Compare campaigns | `/campaigns/compare?ids=a,b`, `/campaigns/compare?ids=<id,id,...>` | Compare campaigns |
| ↳ Ads | `/ads`, `/ads?tab=setup#lead-pipeline-check`, `/ads?tab=campaigns` and 1 more | Ad campaigns |
| ↳ ↳ New ad | `/ads/create?adAccountId=…&platform=…&currency=USD[&adSpecId=…]`, `/ads/ad-cards` | Create an ad |
| ↳ ↳ Ads to approve | `/ads?tab=pending` | Ads waiting for approval |
| ↳ ↳ Ad results | `/ads?tab=insights`, `/ads/experiments` | Ad results and experiments |
| ↳ ↳ Ad audiences | `/ads?tab=custom`, `/ads?deepDive=<id>`, `/ads/audiences` and 1 more | Ad audiences |
| ↳ ↳ Ad account setup | `/ads?tab=setup`, `/ads?tab=setup#spend-controls`, `/ads?agentRequest=<id>#agent-request-<id>` and 2 more | Ad account setup |
| ↳ Boosted posts | `/ads?tab=ads` | Boosted posts and auto-boost |
| ↳ Automations | `/automate`, `/automate?tab=home` | Automation overview |
| ↳ ↳ Workflows | `/automate?tab=workflows`, `/workflows/templates`, `/workflows` and 1 more | Workflows |
| ↳ ↳ Follow-up sequences | `/automate?tab=sequences`, `/sequences` | Sequences |

#### Inbox

| Entry | Opens today at | What it is today |
|---|---|---|
| **Inbox** | `/inbox`, `/inbox?tab=messages` | Direct messages |
| ↳ Messages | `/inbox`, `/inbox?tab=messages` | Direct messages |
| ↳ Comments | `/inbox?tab=comments` | Comments |
| ↳ Mentions | `/inbox?tab=mentions` | Mentions of you |
| ↳ Reviews | `/inbox?tab=reviews` | Customer reviews |
| ↳ Contacts | `/inbox?tab=contacts`, `/contacts`, `/contacts/<id>` | Contacts |
| ↳ ↳ Groups and segments | *group, list page* | Segments and engagement groups |
| ↳ ↳ Leads | `/ads?tab=leads`, `/ads?tab=leads#lead-storage`, `/ads/leads` and 2 more | Leads from ads and site |
| ↳ ↳ People and pages to mention | `/people-and-pages` | People and pages to mention |
| ↳ Send to many (broadcast) | `/automate?tab=broadcasts`, `/broadcasts` | Broadcast a message |
| ↳ Auto-replies | `/automate?tab=auto-respond`, `/growth`, `/growth (old navigation) or /automate?tab=auto-respond` | Auto-respond to comments and DMs |
| ↳ ↳ Chat greeting and quick replies | `/brand?tab=inbox` | What people see when they open a chat with you |
| ↳ Keyword alerts (Listening) | `/inbox?tab=listening` | Listening: keywords and competitors |

#### Insights

| Entry | Opens today at | What it is today |
|---|---|---|
| **Insights** | `/insights`, `/analytics`, `/benchmarks` and 3 more | Results overview |
| ↳ Competitors | `/insights?tab=benchmarks` | Compare with competitors |
| ↳ Experiments | `/insights?tab=experiments`, `/insights?tab=experiments&experiment=<id>` | Experiments |
| ↳ Dashboards | `/insights?tab=dashboards`, `/insights?tab=dashboards&d=<dashboardId>`, `/insights?tab=dashboards&new=<template>` | Custom dashboards |
| ↳ Prediction accuracy | `/insights?tab=calibration` | Prediction accuracy (Calibration) |
| ↳ Weekly report | `/super-admin/ads-command` | Weekly brand report and email |

#### Brand

| Entry | Opens today at | What it is today |
|---|---|---|
| **Brand** | `/brand`, `?setup=<step> on any page`, `?setup=start` and 3 more | Brand identity, colors and pillars |
| ↳ Writing style | `/brand?tab=voice` | Voice and tone |
| ↳ Target market | `/brand?tab=market` | Target market |
| ↳ Logos and assets | `/brand?tab=assets` | Logos and brand assets |
| ↳ Frames | `/brand?tab=frames` | Frames and borders |
| ↳ Offers | `/brand?tab=offers` | Offers |
| ↳ Tags | `/brand?tab=tags`, `/library?label=<key:value>` | Tags and labels |

#### Settings

| Entry | Opens today at | What it is today |
|---|---|---|
| **Settings** | `/settings`, `/settings/account`, `/account/deletion/status` | Your profile and login |
| ↳ You | *group, list page* |   |
| ↳ ↳ Appearance | `/settings/appearance` | Theme and display |
| ↳ ↳ Notifications | `/settings/notifications` | Notification settings |
| ↳ ↳ Privacy | `/settings/privacy` | Privacy and data |
| ↳ Plan and credits | `/settings/plan`, `/settings/plan#trial`, `/settings/plan#extra-seats` and 2 more | Plan and billing |
| ↳ ↳ Credits (Embers) | `/embers/history`, `/flares/history`, `/settings/credits` | Embers (credits): balance and buying |
| ↳ ↳ Redeem a code | `/redeem?code=<code>` | Redeem a code |
| ↳ Team and brands | *group, list page* |   |
| ↳ ↳ Team members | `/settings/organization`, `/settings/organization/create?intent=business-checkout&productId=…` | Team members and roles |
| ↳ ↳ Brands and clients | `/settings/brands`, `/clients` | Brands and clients you manage |
| ↳ ↳ Clean up | `/settings/admin/cleanup` | Workspace cleanup |
| ↳ Connections | *group, list page* |   |
| ↳ ↳ Social accounts | `/connect`, `/connect?more=1`, `/connect?tab=social` and 1 more | Connect social accounts |
| ↳ ↳ Stores and websites | `/connect?tab=content-sources`, `/shopify/link` | Connect a store or website |
| ↳ ↳ Google or Outlook calendar | `/brand?tab=calendar`, `/brand/calendar/connected` | Connect Google or Outlook calendar |
| ↳ ↳ Other apps | `/brand/mailbox/connected`, `/settings/integrations`, `/settings/integrations#pinterest-boards` and 3 more | Other apps: storage, support inbox, video tools |
| ↳ Developers | *group, list page* |   |
| ↳ ↳ API keys and webhooks | `/developers` | API keys, webhooks and MCP |
| ↳ ↳ Connect an AI agent | `/ai-setup`, `/ai-setup#path-claude`, `/ai-setup#path-chatgpt` and 3 more | Connect an AI agent |
| ↳ ↳ Use your own AI provider | `/settings/ai-keys` | Your own AI keys |

#### Community & help

| Entry | Opens today at | What it is today |
|---|---|---|
| **Community & help** | `/community`, `/help`, `/help#start-here` and 4 more | Help center and how-to videos |
| ↳ Contact support | *group, list page* | Contact support or send feedback |
| ↳ Suggest an idea | `/ideas`, `/community?tab=help` | Suggest and vote on ideas |
| ↳ Surveys | `/polls`, `/community`, `/community?tab=polls` | Surveys and polls |
| ↳ Testimonials | `/help/testimonials`, `/community?tab=testimonials`, `/settings/reviews` | Testimonials |
| ↳ Rewards | `/rewards`, `/community?tab=embers`, `/settings/rewards` | Rewards and free months |
| ↳ ↳ Refer a friend | `/referrals`, `/community?tab=referrals` | Refer friends |
| ↳ ↳ Achievements | `/achievements`, `/community?tab=achievements` | Achievements and streaks |
| ↳ ↳ Leaderboards | `/community?tab=community`, `/community/leaderboard`, `/community/milestones` | Leaderboards and milestones |

One arrow is level 2, in the sidebar. Two arrows is level 3, on the page. The staff-only media assembly page stays where it is.

One label differs from the menu review on purpose. "Help and rewards" is **Community & help** here, because an earlier ruling asked for the word Community on one single button. All other labels are as in the review.

### New pages this needs

Small list pages, one component for all of them: a title, one sentence, then rows with an icon, a name, what it is for and its current setting where there is one.

| Page | Address | Holds |
|---|---|---|
| Create | `/studio`, new layout | Five groups: Ask flayr, Post, Video, Voices and characters, Ideas. The last three things you worked on sit on top. |
| Posting rules | `/publish/rules`, new |  The seven rules that live in Brand today. Each row shows its current value, such as "Watermark: on". The old `/brand?tab=…` addresses keep working and mark Publish as active. |
| Settings | `/settings`, new layout | Five groups: You, Plan and credits, Team and brands, Connections, Developers. |
| Community & help | `/community`, new first view | Help search and a link to the help center on top, then Contact support, Suggest an idea, Surveys, Testimonials, Rewards. Its seven `?tab=` ids stay as they are. `/help` is the public help center: leave it alone and link to it, behind its `helpCenter` toggle. |

## Seven pages to calm down

Same controls, better order. For each one: what is wrong, what to build, and where every current part goes.

### 1. One post or video: `/content/[id]`

About 22 panels hide behind a single "More" button (`ContentDetailMore.tsx`). Build a header that never scrolls away, with the name, its status, the one next-step button and a "..." menu (Edit name, Download, Copy, Archive, Delete), then four tabs that live in the address as `?view=`:

| Tab | Holds |
|---|---|
| Edit | Preview, thumbnail, caption per platform, labels, credits, Transitions & punch-ins, Word edit, Background, Edit sections in Video Studio, Review the edit |
| Sound and captions | Captions, Add music, Add voiceover, Voice this, Your take vs the existing version |
| Versions and clips | Auto clips, Combine clips, Cut ads from this video, Hook variants, Test versions, Repurpose for every platform, Export for social, Regenerate from the same prompt, where this post came from |
| Results | AI rating and results, live posts, YouTube A/B test, Boost this post |

Show a tab only when it has something for this kind of content. `?more=1`, `?cut=`, `#content-results` and the other existing links must open the right tab.

### 2. Workflow editor: step list

85 step types with no search (`NodePalette.tsx`). Add a search box that has the focus on open, "Recently used" (last five, stored in the browser), and groups closed by default with a count. Search looks at the name, the description and the group. Dragging, clicking to add and keyboard adding all work as today.

### 3. Calendar: one click, one thing

Clicking a post opens a side panel and a full window together. Open only the side panel (`PostDetailPanel`), with an "Open full view" button for the window (`ReviewPostModal`). On a phone the panel is a bottom sheet. Queued items behave the same way (`QueueItemPanel`).

The drafts panel holds 64 of the 120 controls on this page. Start it closed, behind one button that says "Drafts (20)", and remember when someone opens it.

### 4. Ad campaign: `/ads/[id]`

About 18 sections in one column. Keep the header with Refresh, Pause or Resume, Stop, Delete and Start A/B test. Four tabs in `?view=`:

| Tab | Holds |
|---|---|
| Overview | Delivery, results by ad, per-ad analytics, funnel, organic vs paid, boosted post |
| Audience | Ad sets, Google keywords, search terms, schedule, conversion goals |
| Creative | Creative previews, creative rotation, results by creative, landing destinations, sitelinks and callouts, ad network review |
| Activity | Network activity (change log and live status), deep dive, scheduled check-ins, recommendations |

### 5. Library: `/library`, all tabs

The lowest-rated page in the visual review: 2 out of 5 for order and for cleanliness. Use one card on every tab: the picture, a title of at most two lines, a "..." menu. Load 24 cards at first, not 40. Keep search and sort in view and put the other filters behind one "Filters" button that shows how many are on.

On the Uploaded tab each card shows up to 16 text buttons (`ContentCard.tsx`). Show two, Post and Schedule, and put the rest in a "..." menu in three groups: Use it (Add to queue, Re-use, Voice this, Convert to post, Copy to brand, Save as template), Manage (Edit, Area, Media QA, Transcribe, Details, Brand or Unbrand, Download, Copy URL), and Remove (Archive, Delete). A failed item shows Retry in place of Post. Selecting several cards keeps every bulk action it has today.

### 6. Referrals: `/community?tab=referrals`

13 stacked blocks, with reward rules that contradict each other. First screen: your link with Copy, what you have earned, and progress to the next reward. Then Rewards (tiers, milestones, gift cards, reward preference) and Standing (top referrers, monthly leaderboard, ambassador status). Then "How it works", closed: ways to earn, share rewards today, content virality, reward history, the rules. Do not settle the contradictions yourself: write each pair down for Don.

### 7. Insights: option E, "Split"

Overview becomes Overview, Content and Audience. Competitors, Experiments and Dashboards keep their names and addresses. Overview opens with a three-line summary. One Recommendations list feeds a "need you" count in the header. Calibration becomes a section of Experiments, and `?tab=calibration` opens it. The weekly report joins Dashboards, for staff only: today it is a staff page (`/super-admin/ads-command`), and it keeps that gate. The options page linked above has the full placement, and the feature map lists all 119 parts.

### Second set: seven more pages

The forecast shows these stay heavy after the first seven. Build them after the first set is done and passing, one commit each. Same rule: every control stays.

| Page | What to do |
|---|---|
| Brand overview, `/brand` | Ten forms are open at once, with 40 fields. Turn each into a row with its current value and Edit. The form opens on Edit. |
| Developers, `/developers` | One "..." per key in place of three buttons on each. The new-key form opens from "New key". |
| Account, `/settings/account` | One row and one "..." per connected account. Voices and watermark link to their new places. |
| AI clip, `/compose` | The 26 recent posts listed on the page open from "Choose from Library". The two tools under the main form start closed. |
| Ask flayr, `/chat` | The settings panel starts closed behind one button that names the current models. The recent posts list starts closed. |
| Approval rules, `/settings/approvals` | Each rule is a row with its value and Edit. |
| Drafts, `/publish` | Each draft shows two lines of its caption. Today all of them are shown in full: 3,085 words. |

## The scores we expect

Ariadne gives each screen a complexity score from 0 to 100. Lower is simpler. It counts controls, words, sections and form fields. The expected scores below come from the same formula, with the counts this brief should lead to. The range runs from the best case to the worst.

| | Today | After the menu and the first seven pages | After the second set too |
|---|---:|---:|---:|
| Average score, desktop | 35.9 | 33.4 to 34.2 | 31 to 32.9 |
| Average score, phone | 27 | 25.3 to 26.4 | 22.6 to 25 |
| Heavy screens, desktop | 19 of 29 | 14 | 8 to 13 |
| Heavy screens, phone | 7 of 23 | 5 | 0 |
| Entries in the menu | 22 | 9 | 9 |
| Entries below the first view at 1440 by 900 | 5 | 0 | 0 |

The menu alone moves a score by about one point. What lowers the scores is the work on the pages, which is why there is a second set.

### First set, page by page

| Page | Desktop today | Desktop expected | Phone today | Phone expected |
|---|---:|---:|---:|---:|
| Insights | 52.3 | **36.6 to 46.6** | 47.9 | **32 to 43** |
| Library | 48.2 | **37.3 to 42** | 36.6 | **27.9 to 32.6** |
| Community & help | 40.7 | **28.5 to 33.4** | 33.4 | **24.7 to 30** |
| Calendar | 39.3 | **31.5 to 32.8** | 20 | **20** |
| Create | 36.2 | **30.5 to 33.9** | 28.3 | **23.2 to 27.2** |
| Home (menu only) | 39 | **37.5** | 31.4 | **31.4** |

### Second set, page by page

| Page | Desktop today | Desktop expected | Phone today | Phone expected |
|---|---:|---:|---:|---:|
| Brand overview | 54.7 | **39.6 to 46.8** | 52.1 | **32.9 to 42.7** |
| Developers | 46.7 | **35.6 to 39.4** | 42.5 | **28.6 to 33.7** |
| Account | 46.6 | **36.4 to 41.1** | 42.3 | **30 to 36.2** |
| AI clip | 44.9 | **36.4 to 40.2** | not captured | |
| Ask flayr | 43.2 | **32.5 to 35** | 12.4 | **12.4** |
| Approval rules | 43 | **33.6 to 38.1** | 37.5 | **26.2 to 32.1** |
| Drafts | 40.1 | **33 to 36.1** | 29.8 | **23.8 to 26.8** |

Other things we expect to change:

- **Contrast:** the menu and top bar cause 74 of the 437 desktop contrast faults and 30 of the 240 on phones. The new ones should cause none. No rebuilt page should have any.
- **Visual review:** no rebuilt page below 4 out of 5 for order, cleanliness and readability. Today the Library gets 2, 2 and 3, and the phone calendar 1, 3 and 2. The Insights prototype's first screen got 5, 5 and 5 on desktop.
- **Finding things:** with simulated users, 49 of 56 tasks went to the right place in this menu, against 46 today.
- **The cost:** those tasks took 2.6 clicks on average, against 2.2 today. "Go to anything" is there to win that back. Keep it fast.

How sure this is: the menu counts and the Calendar are counted from the live capture. Insights is based on a measured prototype with sample data. The rest are estimates. Six pieces have no forecast, because the last crawl did not open them: the post page with its panels, the workflow step list, the ad campaign page, the Uploaded tab, Referrals, and the calendar with a post open. Campaigns, Inbox, Contacts and Broadcasts had not finished loading when captured, so their scores today mean nothing.

**A lower score is not the goal by itself.** Hiding a control lowers it too. That is why the parity check has to pass, and why anything used every day stays one click away.

## Look and feel

Use flayr's own design, made quieter. This is a reorganisation, so a regular user must recognise the product at once.

- Take every color, radius, shadow and motion value from `apps/dashboard/src/app/globals.css`, and components from `src/components/ui/`. The font is the one `layout.tsx` loads. No new palette, font or component library.
- flayr has about a dozen themes. Design in the two brand defaults, Flare (dark) and Twilight (light), then look at each new screen in all the others. Colors sit in `src/lib/themes.ts` and `globals.css`.
- One main button per screen. Everything else is quieter. No decorative gradients, glows or badges that are not in the app already.
- Text contrast is at least 4.5:1, and 3:1 for icons and borders that carry meaning. Low contrast was the most common fault in the live review, with 437 findings on desktop. Small tap targets came second, with 220.
- Labels are plain words a bakery owner knows, in sentence case. No em dashes in the interface.
- Every new screen has all of these states: loading, empty (with the one thing to do next), error (with a way to retry), locked by plan, and full.
- Full keyboard use, visible focus, correct roles for the menu, tabs and search. Reduced motion is respected.

## Part one: the design artifact

Publish one artifact, "flayr: new menu sample". Call the artifact guide first and follow it. It is for Don, so the first screen is the product, not a document.

1. **The sample app fills the page.** The new sidebar works: every one of the 127 entries can be reached, and each shows a screen. Build the screens in the list below in full. Every other entry gets its real title, its real sentence and its real list of controls from `menu-e.json`, laid out plainly, never "coming soon".
2. **Full screens:** Home, Create, the post editor, Calendar with the side panel, Needs approval, Posting rules, Campaigns, the ad campaign page, the workflow editor's step list, Inbox messages, Insights Overview, Brand, Settings, Social accounts, Community & help, the post page with its four tabs, Uploads, Referrals.
3. **Controls above the app:** Today or New menu, Basic or Advanced, Dark or Light, Desktop or Phone. "Today" shows the current 22-entry sidebar so the difference is visible in one click.
4. **A second tab, "What moved":** a searchable table of all 119 parts, from today's place to the new one. Above it, the expected scores: today next to expected, for the app and for each rebuilt page, marked "expected" until they are measured.
5. **A third tab, "For you to decide":** the questions at the end of this brief, each with your recommendation and a picture of both answers.

Content is Beta Bakery throughout: sourdough, a Saturday market, a spring menu, believable numbers that agree from screen to screen.

Look at it yourself before you publish: every full screen at 1440 by 900 and 390 by 844, light and dark. Fix overflow, cut text, overlaps and console errors. Publish, then open the published page and check again.

## Part two: the sample in flayr

Build it in this order and commit after each step, so that a run that stops early still leaves something to show.

1. **The switch.** One hook, `useMenuE()`, in `src/lib/menu-e/`. It turns on with `?menu=e`, stays on through a cookie, turns off with `?menu=today`, and is always off when the site is production (`VERCEL_ENV`, not `NODE_ENV`). Everywhere it is read, the variable is called `menuE` and tested plainly: `menuE ? <New /> : <Old />`, or `if (menuE) return <New />`. The parity check depends on that exact name.
2. **The menu table.** `src/lib/menu-e/menu.ts`: every entry with its id, label, old names, address, the addresses that mark it active, and its existing gate fields. Add tests: every entry leads to a page that exists; every menu entry of today's `nav-config.ts`, in both modes, is reachable; every dashboard page marks exactly one entry.
3. **The sidebar, the phone menu and Go to anything.**
4. **The four list pages.**
5. **The first seven pages**, in the order above, then the second set. Reuse the existing panels as they are and move them; do not rewrite their logic. That is what keeps features alive, and it keeps the pull request readable.
6. **States, themes, phone and keyboard** across all of it.

flayr's limits apply: files under 400 lines, functions under 150, no new lint warnings. If the budget runs out, stop after a finished step. Steps 1 to 4 with pages 1 and 3 already make a good sample.

### The gate

After every step, from the Ariadne checkout:

```bash
# People without the switch lose nothing
npx tsx src/cli.ts parity check --register ../flayr-register.json --src ../flayr-menu-e --md ../parity-off.md
# The new menu alone has everything
npx tsx src/cli.ts parity check --register ../flayr-register.json --src ../flayr-menu-e \
  --assume menuE=true --decisions ../decisions.json --md ../parity-on.md
```

Both must say `PASS` before the pull request opens. The second one matters most: with the old menu still in the code, the first passes whatever the new screens lack.

When the second fails, the report names each feature, the page it was on and the file it came from. Put it back. Only write a decision when the feature is really there in another form, such as a label that became an icon button, and say where:

```json
{ "decisions": [
  { "id": "sidebar.campaigns-cdb54", "status": "merged", "into": { "route": "/campaigns" },
    "reason": "Now under Promote", "by": "menu-e run" }
] }
```

`removed` is not yours to use. Also read "Still there, but not on every page it was on" and "Moved" in the report: both pass, and both can hide a slip. The check's own documentation is `docs/parity.md` in Ariadne, including what it cannot see. It proves that code is reachable, not that it works, so also click through each rebuilt page once.

### Keep the expected scores up to date

The forecast gets better as you build. When a page is done, open it at 1440 by 900 and 390 by 844 and count what is really there: controls on the page, controls in the first view, words, sections, fields. Copy `handoff/flayr-menu-e/forecast-plan-2.json` next to the worktrees once, put those numbers in it as that page's `set`, change its `basis` to `counted`, and run:

```bash
npx tsx src/cli.ts forecast --baseline handoff/flayr-menu-e/baseline-desktop.json --plan ../forecast-plan-2.json --md ../forecast-desktop.md
npx tsx src/cli.ts forecast --baseline handoff/flayr-menu-e/baseline-phone.json --plan ../forecast-plan-2.json --md ../forecast-phone.md
```

Use a development account with real-looking content, since an empty page always scores well. If a page ends above its expected range, say so and say why. Do not change the range to fit.

The measured scores come later. Once the preview is up, the full Ariadne run on the preview is compared with this same plan (`--actual`), and each page is marked better, as expected or worse. That run is not part of this job.

### flayr's own checks

Run them one at a time: `npm run typecheck`, `npm test`, `npx eslint src/ --max-warnings 138`, `pnpm build`.

### The pull request

Draft, base `development`, title `feat: sample of the shorter menu (do not merge)`. In the description: the artifact link, the preview address with `?menu=e`, six screenshots with invented content, both parity headlines, the expected-score tables, the decisions file in full, what was not built, and the questions below.

## Done means

- The artifact is published, was checked at both sizes and in both themes, and reaches all 127 entries.
- The draft pull request is open, its preview builds, and `?menu=e` works on it.
- Both parity checks pass, and no decision says `removed`.
- Every page you rebuilt has counted numbers in the forecast, and any page above its expected range is named.
- flayr's typecheck, tests, lint and build pass, with the output quoted.
- With the switch off, the app looks the same as `development`: compare screenshots of Home, Schedule, a post, Ads and Settings.
- A message for Don is written and not sent: four sentences, the artifact link first, then the preview link, then the one decision you most need.

Report what was not finished and what you are unsure of. Do not call a screen done that you have not looked at.

## For Don to decide

1. **Chat, Schedule and Library move one level down** (Create > Ask flayr, Publish > Calendar, Create > Library). An earlier ruling kept all three at the top in Basic. Recommended: move them, because Publish opens on the calendar and Create opens with the chat box on top.
2. **Community & help** as one entry, or Community and Help apart. Recommended: one.
3. **Inbox in Basic.** Today Basic has none. Recommended: show it once an account that receives messages is connected.
4. **Contacts and Broadcasts under Inbox.** Recommended: yes. The other choice is under Promote.
5. **The referral rules that contradict each other.** Which ones are true?

## Known bugs, for separate fixes

Found by reading the code, not triggered on the live site.

- `BroadcastComposer.tsx:37`: a broadcast aimed at a segment alone loses the segment and goes to every subscriber.
- `community/leaderboard/page.tsx:99`: an email address can be used as the public display name.
- `CampaignGoogleDepthPanel.tsx:183`: "Add as negative" replaces the whole list of negative keywords.
- `WorkflowCanvas.tsx:60`: Restore ignores the version you picked and reloads the current one.
