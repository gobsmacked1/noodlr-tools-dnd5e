# Changelog

## 0.2.3

- **Attacks are no longer cut off while Midi QoL waits for reactions.** Each attack or spell may now
  take up to 40 seconds (it was 12), within Noodlr 0.17.9's 120-second turn: Midi waits for every
  reaction prompt (6 seconds each on a table with reactions on), and a Scimitar strike against a
  cleric with several reactions used to be abandoned halfway.

## 0.2.2

- **No more shooting at walls.** A creature that Midi QoL rates as behind total cover (with your cover
  rules, such as Simple Cover 5e) is no longer offered as a target; Midi refuses such an attack
  without rolling, so in the first unattended fight the Hobgoblin Captain "fired" his longbow at the
  wizard for six rounds and never rolled once. The careful default turn also picks an enemy it can
  actually reach.
- When Midi QoL refuses a use anyway, the bot's log now says so.
- Fixed a turn that failed outright when a Multiattack listed an attack without a target.

## 0.2.1

- **NPCs also decide whether to hide when the world starts,** for the scene that is active then, not
  only when a Gamemaster activates a scene. It happens once per launch: a browser reload, or the
  hosted bot reconnecting, does not make them decide again.

## 0.2.0

- **NPCs may lie in wait.** When a scene becomes the active one, each non-player character that no
  player character can see decides for itself whether to hide. Hostile creatures tend to set an
  ambush; friendly and neutral ones tend to stay in view. A creature that hides makes a real
  Stealth roll, shown only to Gamemasters, and Stealthy (if active) hides it with that result;
  without Stealthy it gets the system's Hiding status. Setting: "NPCs may hide when a scene is
  activated" (on by default). To undo, remove the creature's Hiding status.
- **NPCs act in character.** With Noodlr 0.17.0 or later, each NPC reads what your notes in
  Noodlr's NPC memory say about it (personality, goals, loyalties) once per fight, and uses them for
  its turns and its decision to hide. Only notes that name the creature are used, never rules
  text, and it is told never to say their secrets aloud.

## 0.1.3

- **Bows work again for creatures with a free hand, and never stall a turn.** A two-handed weapon
  is not offered while the creature has a shield equipped (Midi QoL refuses that attack when its
  two-handed check is on); the goblin boss with a shield now uses its scimitar. And whatever Midi
  refuses, a single attack can no longer hold up the whole turn: after 12 seconds the turn moves on.
- **No swinging through windows.** A creature seen through a window or an invisible wall is marked
  as out of walking reach: it can still be shot at, but not attacked in melee.

## 0.1.2

- **A creature with no arrows no longer tries to shoot.** A bow or crossbow is offered only when
  the creature has ammunition to load (and Midi QoL is not set to ask the Gamemaster to confirm
  ammunition). The test goblin had a shortbow but no arrows: Midi refused the shot and waited for
  a click that never came, so the turn ran out. Out of ammunition, a creature closes in and uses
  a melee weapon or natural attack instead.
- **Proficiency counts.** A weapon the creature is not proficient with is marked as such in its
  options, the model is told to prefer proficient weapons, and the careful default picks a
  proficient attack first. A creature with no attack it can make at all is told so, and dashes,
  dodges or hides. (An unarmed strike is used when the sheet has an Unarmed Strike item.)

## 0.1.1

- **NPC turns finish in time.** The first live turn spent its whole 30 seconds choosing, so the
  attack was cut off before it rolled. The model now has at most 12 seconds to choose (a retry
  only if there is time for it, otherwise the careful default), and it is asked to keep its
  reasoning short, which brings a choice down to about two seconds. With Noodlr 0.15.1 or later.
- What each NPC chose and how long it took now appears in the hosted bot's log.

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
