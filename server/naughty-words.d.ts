declare module 'naughty-words' {
  /** Word lists by language code. */
  const words: Record<string, string[] | undefined>;
  export default words;
}
