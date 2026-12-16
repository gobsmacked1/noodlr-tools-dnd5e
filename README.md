# noodlr-tools-dnd5e

An optional companion module for [noodlr](https://github.com/gobsmacked1/noodlr), the AI game
master for Foundry VTT, on the D&D 5e system. Nobody has to install it: noodlr works the same
without it.

**What it will do (in development):** when no human Gamemaster is online and noodlr's hosted bot
is running a combat, it plays the non-player characters' turns. On each NPC's turn it reads what
that creature perceives and what its sheet lets it do (attacks, spells, bonus actions, movement),
asks a model to choose, and carries the choice out through Midi QoL, which rolls and applies
everything. The model chooses; it never decides whether an attack hits or how much it hurts.

Without Midi QoL active, NPC turns stay on noodlr's turn timer.

**Cost:** NPC turns call a model far more often than conversation does. The module has its own
model setting, separate from Polly's, and defaults to a fast, inexpensive model
(`deepseek/deepseek-v4.1-flash-1214` on OpenRouter). Choose an expensive model here with care.

Requires Foundry VTT 14, the D&D 5e system and noodlr. MIT licensed.
