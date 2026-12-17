/** Parks a half-filled form while the owner visits another screen (the route unmounts); one-shot, in memory. */
const drafts = new Map<string, unknown>();

export const formDraft = {
  put<T>(key: string, values: T) {
    drafts.set(key, values);
  },
  take<T>(key: string): T | undefined {
    const value = drafts.get(key) as T | undefined;
    drafts.delete(key);
    return value;
  },
};
