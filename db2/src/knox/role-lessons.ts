// Instructions for model reads, never a claim that deterministic code understood prose.
// Separate machine lesson: checked after all document reads; never added to model messages.
export { REPRINT_LESSON } from './reprints.ts';
export const ROLE_LESSONS = [{
  id: 'source-line-completeness',
  instruction: 'A passing quote check proves only the fees submitted, not that every fee was read. Review each shown source line, including other prices and account or tier scopes in a quoted row; leave a line unresolved when its context does not support a decision.',
  evidence: '#1092; second-look source receipts and completeness regression tests',
}] as const;
