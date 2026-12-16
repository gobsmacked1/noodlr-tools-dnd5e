# Changelog

## 0.1.0

First release. Needs Noodlr 0.15.0, the D&D 5e system 6.1.2, and Midi QoL to do anything.

- **NPC turns, played by a model.** While Noodlr's hosted bot runs a combat with no Gamemaster
  online, each non-player character's turn is read from its sheet: its attacks, spells (with
  slots or uses left), bonus actions and Multiattack, the creatures it can perceive and how far
  away they are. A model chooses a move, an action, a bonus action and an optional line spoken
  aloud; Midi QoL rolls and applies everything. The creature's role (Artillery, Brute, Soldier,
  Skirmisher, Lurker, Controller, and Leader on top) shapes how it fights.
- **Never stuck.** A choice that cannot be carried out is sent back once with the reason; if there
  is still no usable answer, the creature takes a careful default turn (attack the nearest enemy
  it can reach, else close in, else Dodge). Noodlr moves the fight on after 30 seconds whatever
  happens.
- **Its own model setting**, separate from Polly's, defaulting to an inexpensive one
  (`deepseek/deepseek-v4.1-flash-1214`, about a hundredth of a cent per turn). NPC turns call a
  model far more often than conversation does.
- Not yet offered: area spells that need a template placed on the map, reactions, legendary and
  lair actions.
