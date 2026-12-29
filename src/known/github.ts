import type { Service, ToolFacts } from '../services.js';

const others: ToolFacts = { effect: 'read', untrusted: true };
/** Others can see it, and some get an email about it. */
const post: ToolFacts = { effect: 'post' };

/**
 * GitHub's own server has over sixty tools. We ask only for these, because a model chooses badly
 * from a long list, and because what is not there cannot go wrong.
 */
const tools: Record<string, ToolFacts> = {
  get_me: { effect: 'read' },
  search_repositories: others,
  search_code: others,
  get_file_contents: others,
  get_repository_tree: others,
  list_branches: others,
  list_commits: others,
  get_commit: others,
  list_releases: others,
  search_issues: others,
  list_issues: others,
  issue_read: others,
  search_pull_requests: others,
  list_pull_requests: others,
  pull_request_read: others,
  actions_list: others,
  actions_get: others,
  get_job_logs: others,

  create_branch: { effect: 'change' },
  // Takes in the changes of the branch it goes to.
  update_pull_request_branch: { effect: 'change' },
  // Only the person sees it until the review is sent.
  add_comment_to_pending_review: { effect: 'draft' },

  push_files: post,
  issue_write: post,
  add_issue_comment: post,
  create_pull_request: post,
  update_pull_request: post,
  add_reply_to_pull_request_comment: post,
  pull_request_review_write: post,

  // It can start a release, and is hard to undo.
  merge_pull_request: { effect: 'run' },
};

export const github: Service = {
  id: 'github',
  name: 'GitHub',
  description: 'Reads code, issues and checks, and opens, reviews and merges pull requests.',
  server: {
    url: 'https://api.githubcopilot.com/mcp/',
    headers: { 'X-MCP-Tools': Object.keys(tools).join(',') },
  },
  signIn: {
    key: {
      name: 'Authorization',
      prefix: 'Bearer ',
      setupUrl: 'https://github.com/settings/personal-access-tokens/new',
    },
  },
  tools,
};
