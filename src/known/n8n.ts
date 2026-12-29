import type { OtherGateway } from '../others.js';

/**
 * n8n has about seventy tools, most of them for building workflows. We offer the ones for finding
 * and running them, and ask for no more than that when signing in.
 */
export const n8n: OtherGateway = {
  id: 'n8n',
  name: 'n8n',
  description: 'Finds and runs the workflows that you let it use in n8n.',
  example: 'http://localhost:5678',
  ways: [
    {
      path: '/mcp-server/http',
      scopes: ['workflow:read', 'workflow:execute', 'execution:read'],
      tools: {
        search_workflows: { effect: 'read' },
        get_workflow_details: { effect: 'read' },
        // A workflow can do anything.
        execute_workflow: {
          effect: 'run',
          about: {
            kind: 'workflow',
            from: 'workflowId',
            look: {
              tool: 'get_workflow_details',
              input: { detailLevel: 'execution' },
              at: ['workflow', 'name'],
            },
          },
        },
        search_workflow_executions: { effect: 'read' },
        // A result can have what others wrote, such as emails.
        get_workflow_execution: { effect: 'read', untrusted: true },
      },
    },
    // The "MCP Server Trigger" of one workflow, with tools that its maker chose.
    { path: '/mcp/' },
    { path: '/mcp-test/' },
  ],
};
