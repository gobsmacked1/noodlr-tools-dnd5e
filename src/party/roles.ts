// Who in the party does what at a door or a meeting, as a table decides without discussing it: the
// best lock-picker (carries thieves' tools; best Dexterity), the strongest at forcing (Athletics),
// the sharpest eyes for a hidden door (Perception), the voice for a stranger (Persuasion, else
// Charisma). Pure: takes plain facts read from the sheets.

export interface MemberFacts {
  id: string;
  name: string;
  thievesTools: boolean;
  dex: number;
  athletics: number;
  perception: number;
  persuasion: number;
}

const best = (list: MemberFacts[], score: (m: MemberFacts) => number) =>
  [...list].sort((a, b) => score(b) - score(a))[0] ?? null;

export function partyRoles(members: MemberFacts[]): {
  lockpicker: MemberFacts | null;
  forcer: MemberFacts | null;
  searcher: MemberFacts | null;
  talker: MemberFacts | null;
} {
  return {
    lockpicker: best(
      members.filter((m) => m.thievesTools),
      (m) => m.dex,
    ),
    forcer: best(members, (m) => m.athletics),
    searcher: best(members, (m) => m.perception),
    talker: best(members, (m) => m.persuasion),
  };
}
