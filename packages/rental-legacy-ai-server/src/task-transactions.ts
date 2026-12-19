/** Rental compatibility uses the platform transaction boundary and its exact
 * participant identity. Deployment selection stays in the original host adapter. */
export { createAiTaskTransactionBoundary, isStrictAiTaskTransactionBoundary, withRequiredHeldAiTaskTransaction,
  type AiTaskTransactionReference, type AiTaskTransactionAuthority, type AiTaskTransactionBoundary }
  from '@rental-os/ai-native-server/task-transactions';
