# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

One developer who runs several projects and several AI workers at the same time. They open the web UI mostly on a phone, between other things, and sometimes on the Mac where the workers run. Their job is to unblock workers fast: answer questions, allow or deny actions, then leave.

## Product Purpose

Central Brain is the durable memory and work ledger for AI coding agents. The web UI shows each goal, its contract, its workers and its evidence. Success means that no worker waits long for a decision, and that the user can trust "done" without reading the code.

## Positioning

A goal is a locked contract. A worker carries it out alone and stops only for a decision that belongs to the user. A goal is complete only when every required criterion has recorded evidence.

## Operating Context

- `brain ui` serves the UI from the user's own Mac. The phone reaches it over the local network or a private network.
- Sessions are short and frequent. A notification often brings the user in.
- Live events update the open page. Unsent text must survive those updates.

## Capabilities and Constraints

- Screens: goals, needs you, new goal, goal page.
- Functions: filter and search goals, browse by project, create a goal, change its project, read its contract and evidence, answer or dismiss questions, allow or deny actions with a note, start, resume and stop a worker, chat with a worker, follow the timeline.
- Terms: goal, contract, success criterion, evidence, worker, needs you, decision.
- Plain HTML, CSS and JavaScript in `web/`. There is no build step and no framework.
- The UI works without internet access. It loads no third-party asset at run time.
- All server text is escaped before it is rendered. Links allow only http, https and mailto.
- The redesign uses only data that the server already sends.

## Evidence on Hand

- A demo database with invented projects (recipe-box, garden-api, photo-sort) supplies screenshots. Real goals never appear in public images.
- There are no customers, testimonials or usage figures. Do not invent any.

## Product Principles

1. What waits on the user comes first on every screen.
2. Goal state is readable without opening anything.
3. Evidence sits next to the claim that it proves.
4. A decision takes the fewest possible taps, but the user always sees what they allow.
5. The worker's progress is quiet. Only a need for the user is loud.

## Accessibility & Inclusion

- WCAG AA contrast in light and dark themes.
- Full keyboard use and visible focus. Touch targets of at least 44 px.
- State is never shown by colour alone. Reduced motion is respected.
