/** Synthetic E2E accounts, created by `start-e2e-server.ts` in a throwaway database. */
export const E2E_PASSWORD = 'e2e-pass-2026';

export const E2E_USERS = {
  reception: {
    username: 'e2e_reception',
    fullName: 'E2E Reception',
    pin: '2580',
    roles: ['reception'],
  },
  assistant: {
    username: 'e2e_assistant',
    fullName: 'E2E Assistant',
    pin: '2468',
    roles: ['doctor_assistant'],
  },
  // Billing desk: holds billing.bill.cancel and billing.refund.create but not discount.approve.
  cashier: { username: 'e2e_cashier', fullName: 'E2E Cashier', pin: '4826', roles: ['cashier'] },
  // A cashier nobody else uses: its counter starts empty, so the day-close figures are exact (flow 5).
  counter: { username: 'e2e_counter', fullName: 'E2E Counter', pin: '7531', roles: ['cashier'] },
  admin: { username: 'e2e_admin', fullName: 'E2E Admin', pin: '1357', roles: ['admin'] },
  // Linked to Dr. Sunita Verma's doctor profile: her verification queue (OPD-02, docs/11 §2.7).
  doctor: { username: 'e2e_doctor', fullName: 'E2E Doctor', pin: '8642', roles: ['doctor'] },
  // Lab test setup (LAB-01): edits ranges and marks a test's setup as checked.
  pathologist: {
    username: 'e2e_pathologist',
    fullName: 'E2E Pathologist',
    pin: '9173',
    roles: ['pathologist'],
  },
  // Sample collection (LAB-02): draws tubes, writes the lab number, rejects and redraws.
  labTech: { username: 'e2e_lab_tech', fullName: 'E2E Lab Tech', pin: '5193', roles: ['lab_tech'] },
  // Holds queue.display.manage (the waiting-room TV link); admins do not by default.
  owner: { username: 'e2e_owner', fullName: 'E2E Owner', pin: '3691', roles: ['owner'] },
} as const;
