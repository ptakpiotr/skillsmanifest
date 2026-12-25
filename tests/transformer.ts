import { stripTypeScriptTypes } from 'node:module';

export default {
  /**
   * Removes TypeScript syntax while preserving ES module imports for Jest.
   * @param source - Original TypeScript test source.
   * @param filename - Source path included in diagnostic locations.
   * @returns JavaScript that Jest can execute through its ESM runtime.
   */
  process(source: string, filename: string): { code: string } {
    return { code: stripTypeScriptTypes(source, { mode: 'strip', sourceUrl: filename }) };
  },
};
