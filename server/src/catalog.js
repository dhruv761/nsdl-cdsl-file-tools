// Catalog of operations and transaction categories, derived from the inspected
// generator projects (server/vendor) and the NSDL/CDSL technical specifications.
// Only categories a generator actually implements are enabled. Categories that the
// specifications describe but no generator implements are listed as unavailable with
// the reason, so the UI never offers an operation that would silently do nothing.

export const CATALOG = {
  NSDL: {
    label: 'NSDL',
    operations: {
      batch: {
        label: 'Batch upload file',
        description: 'Fixed-width upload file: {} markers, 50-char header, detail records, 150-char trailer.',
        generator: 'nsdl-batch',
        template: 'NSDL_Batch_Input_Template.xlsx',
        // Every sheet generate.js reads, in its own processing order.
        generatorSheets: ['Pledge Invocation', 'BO-to-BO', 'IDT (NSDL to CDSL)'],
        categories: [
          { id: 'bo-bo', label: 'BO-to-BO', code: '904', sheet: 'BO-to-BO' },
          { id: 'idt', label: 'IDT (NSDL to CDSL)', code: '925', sheet: 'IDT (NSDL to CDSL)' },
          { id: 'pledge-invocation', label: 'Pledge Invocation', code: '910', sheet: 'Pledge Invocation' },
          {
            id: 'pledge-closure', label: 'Pledge Closure', code: '911', sheet: null,
            unavailable: 'Defined in the NSDL Pledge Invocation/Closure specification (138-char detail), but NSDL_NodeJS_Manual_File_Generator does not implement 911.',
          },
        ],
      },
      response: {
        label: 'Response file',
        description: 'Fixed-width response: instruction response (904/925) or pledge response (908).',
        generator: 'nsdl-response',
        template: 'NSDL_Response_Input_Template.xlsx',
        supportsTestRejection: true,
        categories: [
          { id: 'bo-bo', label: 'BO-to-BO', code: '904', sheet: 'BO-to-BO' },
          { id: 'idt', label: 'IDT (NSDL to CDSL)', code: '925', sheet: 'IDT (NSDL to CDSL)' },
          { id: 'pledge-invocation', label: 'Pledge Invocation', code: '908', sheet: 'Pledge Invocation' },
          { id: 'pledge-closure', label: 'Pledge Closure', code: '908', sheet: 'Pledge Closure' },
        ],
      },
    },
  },
  CDSL: {
    label: 'CDSL',
    operations: {
      batch: {
        label: 'Common Upload file',
        description: 'Common header line followed by one XML-tagged detail line per transaction.',
        generator: 'cdsl-batch',
        template: 'CDSL_Batch_Input_Template.xlsx',
        generatorSheets: ['BO-to-BO', 'IDT (NSDL to CDSL)', 'Pledge Invocation', 'Pledge Release-Closure'],
        categories: [
          { id: 'bo-bo', label: 'BO-to-BO (Off/On market)', code: '05', sheet: 'BO-to-BO' },
          { id: 'idt', label: 'IDT (NSDL to CDSL)', code: '04', sheet: 'IDT (NSDL to CDSL)' },
          { id: 'pledge-invocation', label: 'Pledge Invocation / Confiscation', code: '07/C', sheet: 'Pledge Invocation' },
          { id: 'pledge-release', label: 'Un-pledge / Pledge Release', code: '07/U', sheet: 'Pledge Release-Closure' },
        ],
      },
      response: {
        label: 'Response file (DPM6)',
        description: 'DPM6 success/failure report: success lines, failure lines with <ErrorMsg>/<Error>, then total~success~failure.',
        generator: 'cdsl-response',
        template: 'CDSL_Response_Input_Template.xlsx',
        categories: [
          { id: 'bo-bo', label: 'BO-to-BO', code: '05', sheet: 'BO-to-BO (05)', outputName: 'CDSL BO-BO.txt' },
          { id: 'idt', label: 'IDT', code: '04', sheet: 'IDT (04)', outputName: 'CDSL IDT.txt' },
          { id: 'pledge-invocation', label: 'Pledge Invocation / Confiscation', code: '07/C', sheet: 'Pledge Invocation (07-C)', outputName: 'CDSL Pledge Confiscation.txt' },
          {
            id: 'pledge-release', label: 'Un-pledge / Pledge Release', code: '07/U', sheet: 'Pledge Release (07-U)',
            unavailable: 'The CDSL response generator reads this sheet, but its CLI defines no output filename for 07-U and stops with an error. Confirm the filename to enable it.',
          },
        ],
      },
    },
  },
};

export function findOperation(depository, operation) {
  const dep = CATALOG[depository];
  const op = dep?.operations?.[operation];
  return op ? { dep, op } : null;
}

export function findCategory(depository, operation, categoryId) {
  const found = findOperation(depository, operation);
  if (!found) return null;
  if (categoryId === 'all') return { ...found, category: { id: 'all', label: 'All populated sheets', sheet: null } };
  const category = found.op.categories.find((c) => c.id === categoryId);
  return category ? { ...found, category } : null;
}

export function publicCatalog() {
  return Object.fromEntries(Object.entries(CATALOG).map(([depId, dep]) => [depId, {
    label: dep.label,
    operations: Object.fromEntries(Object.entries(dep.operations).map(([opId, op]) => [opId, {
      label: op.label,
      description: op.description,
      template: op.template,
      supportsTestRejection: Boolean(op.supportsTestRejection),
      allowAll: Boolean(op.generatorSheets),
      categories: op.categories.map(({ id, label, code, sheet, unavailable }) => ({ id, label, code, sheet, unavailable: unavailable || null })),
    }])),
  }]));
}
