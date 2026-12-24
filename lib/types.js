/**
 * Host-side data model of Vicissitude-Plume.
 * @module @trisetide/vicissitude-plume/types
 */
export const WIKI_TOOL_NAMES = ['wiki_search', 'wiki_read', 'wiki_commit', 'wiki_history', 'wiki_lint'];
export const WIKI_TOOL_NAME_ZH = {
    wiki_search: '搜索记忆',
    wiki_read: '读取记忆',
    wiki_commit: '提交记忆',
    wiki_history: '记忆历史',
    wiki_lint: '检查记忆',
};
/** Maximum number of operations accepted by one wiki_commit call. */
export const MAX_WIKI_COMMIT_OPERATIONS = 200;
//# sourceMappingURL=types.js.map