/**
 * Demo students created by `npm run db:seed` (non-production only), shared with
 * `dev:reset-demo-passwords` and `dev:credentials` so the three scripts always agree.
 * IDs: EP900xx are the original grade-9 students; EP9GGnn = grade GG, student nn.
 * Every full name starts with "Demo Student" (the reset script only touches such accounts).
 */
export interface DemoStudent {
  epId: string;
  fullName: string;
  displayName: string;
  grade: number;
}

const PER_GRADE: Record<number, [string, string]> = {
  6: ["Nimal", "Sachini"],
  7: ["Tharindu", "Hiruni"],
  8: ["Pasindu", "Nethmi"],
  10: ["Kavindu", "Sanduni"],
  11: ["Isuru", "Dulani"],
};

export const DEMO_STUDENTS: readonly DemoStudent[] = [
  { epId: "EP90001", fullName: "Demo Student One", displayName: "Kasun", grade: 9 },
  { epId: "EP90002", fullName: "Demo Student Two", displayName: "Dilini", grade: 9 },
  { epId: "EP90003", fullName: "Demo Student Three", displayName: "Ravindu", grade: 9 },
  ...Object.entries(PER_GRADE).flatMap(([g, names]) =>
    names.map((displayName, i) => ({ epId: `EP9${g.padStart(2, "0")}0${i + 1}`, fullName: `Demo Student G${g}-${i + 1}`, displayName, grade: Number(g) })),
  ),
];

export const DEMO_STUDENT_IDS: readonly string[] = DEMO_STUDENTS.map((s) => s.epId);
