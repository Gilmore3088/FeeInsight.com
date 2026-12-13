// Instructions for model reads, never a claim that deterministic code understood prose.
export const ROLE_LESSONS = [{
  id: 'source-line-completeness',
  instruction: 'A passing quote check proves only the fees submitted, not that every fee was read. Review each shown source line, including other prices and account or tier scopes in a quoted row; leave a line unresolved when its context does not support a decision.',
  evidence: '#1092; second-look source receipts and completeness regression tests',
}] as const;
