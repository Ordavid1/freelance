// Firestore stub for routes that read users/{uid}/profileSources/{provider}: `imports` maps provider to stored sourceText.
export function storedSourcesFirestore(uid, imports = {}) {
  const ref = (provider) => ({ provider });
  const chain = { collection: () => chain, doc: (id) => id === uid ? chain : ref(id) };
  return {
    firestore: () => ({
      collection: () => chain,
      getAll: async (...refs) => refs.map(({ provider }) => {
        const sourceText = imports[provider];
        const data = { ownerUid: uid, import: { provider, sourceText } };
        return { exists: typeof sourceText === 'string', get: (key) => data[key] };
      }),
    }),
  };
}
