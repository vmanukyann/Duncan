// Duncan Hall floor plans, transcribed from the hall's room-pick spreadsheet.
// Each floor is a grid: x = column (left→right), y = row (top→bottom).
// Every entry: [label, kind, x, y, w, h]
//
// kind codes (rooms you can pick):
//   S = Single   D = Double   T = Triple   Q = Quad
//   SD = Super Double   ST = Super Triple   ML = "Meat Locker" double
// kind codes (not pickable):
//   FY = First-year held   RR = Rector reserved   STAFF = Hall staff
//   CHAPEL, COMMON (lounge/study/kitchen), FAC (stairs, bathroom, etc.)
//
// To fix a room, just edit its line. Coordinates don't need to be exact.

export const KINDS = {
  S:      { name: "Single",          cap: 1, color: "#f4b183", pickable: true },
  D:      { name: "Double",          cap: 2, color: "#a9d18e", pickable: true },
  SD:     { name: "Super Double",    cap: 2, color: "#7fc06a", pickable: true },
  ML:     { name: "Meat Locker",     cap: 2, color: "#a9d18e", pickable: true },
  T:      { name: "Triple",          cap: 3, color: "#b4a7d6", pickable: true },
  ST:     { name: "Super Triple",    cap: 3, color: "#9b8ad0", pickable: true },
  Q:      { name: "Quad",            cap: 4, color: "#6fa8dc", pickable: true },
  FY:     { name: "First-Year Held", cap: 0, color: "#e06666", pickable: false },
  RR:     { name: "Rector Reserved", cap: 0, color: "#ffe14d", pickable: false },
  STAFF:  { name: "Hall Staff",      cap: 0, color: "#8e7cc3", pickable: false },
  CHAPEL: { name: "Chapel",          cap: 0, color: "#8e7cc3", pickable: false },
  COMMON: { name: "Common Space",    cap: 0, color: "#d5a6bd", pickable: false },
  FAC:    { name: "Facilities",      cap: 0, color: "#b7b7b7", pickable: false },
};

// Shared shape of the 1A / 1B wings, floor-prefix gets swapped in.
function wings(f, opts = {}) {
  const n = (s) => `${f}${s}`;
  const k = opts.kinds || {};
  const kind = (num, dflt) => k[num] ?? dflt;
  return [
    // A wing, outer column
    [n("27"),  kind("27", "D"),  0, 1, 1, 1],
    ["Stairs", "FAC",            0, 2, 1, 1],
    [n("25"),  kind("25", "Q"),  0, 3, 1, 2],
    [n("23"),  kind("23", "Q"),  0, 5, 1, 2],
    [n("21"),  kind("21", "Q"),  0, 7, 1, 1],
    [n("19"),  kind("19", "SD"), 0, 8, 1, 1],
    [n("17"),  kind("17", "Q"),  0, 9, 1, 1],
    [n("15"),  kind("15", "S"),  0, 10, 1, 1],
    [n("13"),  kind("13", "D"),  0, 11, 1, 1],
    ["Lounge", "COMMON",         0, 12, 3, 2],
    ["Study",  "COMMON",         1, 0, 2, 1],

    // A wing, row along the top hallway
    [n("12"),  kind("12", "FY"), 3, 7, 1, 1],
    [n("10"),  kind("10", "D"),  4, 7, 1, 1],
    [n("08"),  kind("08", "D"),  5, 7, 1, 1],
    [n("06"),  kind("06", "FY"), 6, 7, 1, 1],
    [n("04"),  kind("04", "S"),  7, 7, 1, 1],
    ["Bathroom", "FAC",          2, 9, 2, 2],
    [n("09"),  kind("09", "S"),  4, 9, 1, 1],
    [n("07"),  kind("07", "FY"), 5, 9, 1, 1],
    [n("05"),  kind("05", "FY"), 6, 9, 1, 1],
    [n("03"),  kind("03", "FY"), 7, 9, 1, 1],
    [n("01"),  kind("01", "FY"), 8, 9, 1, 1],
    ["Elevator", "FAC",          9, 9, 1, 1],
    ["Trash",  "FAC",            9, 10, 1, 1],

    // B wing, vertical hallway
    [n("31"),  kind("31", "FY"), 9, 11, 1, 1],
    [n("33"),  kind("33", "FY"), 9, 12, 1, 1],
    [n("35"),  kind("35", "FY"), 9, 13, 1, 1],
    [n("37"),  kind("37", "S"),  9, 14, 1, 1],
    ["Lounge", "COMMON",         6, 15, 2, 2],
    ["Bathroom", "FAC",          8, 15, 2, 2],

    // B wing, long hallway
    [n("46"),  kind("46", "Q"),  12, 16, 1, 1],
    [n("46A"), kind("46A", "Q"), 13, 16, 2, 1],
    [n("48"),  kind("48", "Q"),  15, 16, 1, 1],
    [n("50"),  kind("50", "D"),  16, 16, 1, 1],
    ["Study",  "COMMON",         17, 16, 2, 2],
    [n("39"),  kind("39", "T"),  8, 18, 1, 1],
    [n("41"),  kind("41", "D"),  9, 18, 1, 1],
    [n("43"),  kind("43", "Q"),  10, 18, 1, 1],
    [n("45"),  kind("45", "SD"), 11, 18, 1, 1],
    [n("47"),  kind("47", "Q"),  12, 18, 2, 1],
    [n("49"),  kind("49", "Q"),  14, 18, 1, 1],
    [n("51"),  kind("51", "Q"),  15, 18, 1, 1],
    [n("53"),  kind("53", "D"),  16, 18, 1, 1],
    ["Stairs", "FAC",            17, 18, 2, 2],
  ];
}

// Hallway tiles (drawn flat), same on every floor: [x, y, w, h]
export const HALLS = [
  [1, 1, 1, 11],   // A wing vertical
  [2, 8, 8, 1],    // A wing horizontal
  [10, 8, 1, 8],   // B wing vertical
  [8, 17, 9, 1],   // B wing long hall
  [11, 16, 1, 1],
];

export const FLOORS = [
  {
    id: 1, name: "Floor 1",
    hallLabels: [["12 FY (2 Triple, 3 Double)", 6, 8], ["11 FY (1 Triple, 4 Double)", 10, 12]],
    rooms: [
      ...wings("1"),
      ["122",  "Q",  2, 2, 1, 1],
      ["120A", "Q",  2, 3, 1, 2],
      ["120",  "Q",  2, 5, 1, 1],
      ["118",  "D",  2, 6, 1, 1],
      ["Closet", "FAC", 2, 7, 1, 1],
      ["Exit", "FAC", 8, 7, 1, 1],
      ["Office", "FAC", 9, 8, 1, 1],
      ["Rector", "STAFF", 9, 1, 2, 6],
      ["Mailroom", "FAC", 10, 7, 2, 1],
      ["Stairs", "FAC", 12, 3, 2, 4],
      ["Rector Office", "STAFF", 14, 5, 1, 3],
      ["Kitchen", "COMMON", 15, 6, 2, 2],
      ["The Buff", "COMMON", 17, 6, 2, 2],
      ["24 Lounge", "COMMON", 15, 8, 4, 4],
      ["Lobby", "COMMON", 11, 9, 4, 2],
      ["134", "FY", 11, 11, 1, 3],
      ["136", "FY", 11, 14, 1, 1],
      ["138", "S", 11, 15, 1, 1],
      ["144", "Q", 11, 16, 1, 1],
    ],
  },
  {
    id: 2, name: "Floor 2",
    hallLabels: [["12 FY (2 Triple, 3 Double)", 6, 8], ["10 FY (5 Double)", 10, 12]],
    rooms: [
      ...wings("2", { kinds: { "04": "FY", "03": "D", "01": "D" } }),
      ["Asst. Rector", "STAFF", 2, 2, 2, 3],
      ["220", "D", 2, 5, 1, 1],
      ["218", "D", 2, 6, 1, 1],
      ["Closet", "FAC", 2, 7, 1, 1],
      ["Closet", "FAC", 8, 7, 1, 1],
      ["Priest in Res.", "STAFF", 9, 1, 2, 6],
      ["Housekeeping", "FAC", 10, 7, 2, 1],
      ["Stairs", "FAC", 12, 3, 2, 4],
      ["St. Walter Chapel", "CHAPEL", 14, 4, 5, 5],
      ["5 Man (230 & 232)", "RR", 11, 9, 2, 2],
      ["234", "FY", 11, 11, 1, 2],
      ["236", "FY", 11, 13, 1, 2],
      ["238", "FY", 11, 15, 1, 1],
      ["244", "Q", 11, 16, 1, 1],
    ],
  },
  {
    id: 3, name: "Floor 3",
    hallLabels: [["11 FY (1 Triple, 4 Double)", 6, 8], ["11 FY (4 Double, 1 Triple)", 10, 12]],
    rooms: [
      ...wings("3", { kinds: { "04": "FY", "07": "T", "03": "D", "01": "D", "31": "D" } }),
      ["322",  "Q",  2, 2, 1, 1],
      ["320A", "Q",  2, 3, 1, 2],
      ["320",  "Q",  2, 5, 1, 1],
      ["318",  "D",  2, 6, 1, 1],
      ["Closet", "FAC", 2, 7, 1, 1],
      ["302", "ST", 8, 6, 1, 2],
      ["Asst. Rector", "STAFF", 9, 2, 2, 5],
      ["Housekeeping", "FAC", 10, 7, 2, 1],
      ["Stairs", "FAC", 12, 3, 2, 4],
      ["6 Man (330 & 332)", "RR", 11, 9, 2, 2],
      ["334", "FY", 11, 11, 1, 2],
      ["336", "FY", 11, 13, 1, 1],
      ["338", "S", 11, 14, 1, 2],
      ["344", "FY", 11, 16, 1, 1],
    ],
  },
];

// Meat lockers: mark them (they're picked like normal doubles)
for (const f of FLOORS) {
  for (const r of f.rooms) if (["201", "203", "301", "303"].includes(r[0])) r[1] = "ML";
}

export const QUIRKY = {
  "119": "Super Double", "145": "Super Double", "219": "Super Double", "245": "Super Double",
  "302": "Super Triple",
  "201": "Meat Locker (201/203)", "203": "Meat Locker (201/203)",
  "301": "Meat Locker (301/303)", "303": "Meat Locker (301/303)",
};
