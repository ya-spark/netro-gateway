import type { Service, ToolFacts } from '../services.js';

type Tools = Record<string, ToolFacts>;

const all = (names: string[], facts: ToolFacts): Tools =>
  Object.fromEntries(names.map((name) => [name, facts]));
const read: ToolFacts = { effect: 'read' };
/** Reads what others can have written, such as a mail or the name of a shared file. */
const others: ToolFacts = { effect: 'read', untrusted: true };
const change: ToolFacts = { effect: 'change' };
const remove: ToolFacts = { effect: 'delete' };

/** Google's own servers. One key file, made by the person, works for all of them. */
function google(
  id: string,
  name: string,
  description: string,
  host: string,
  scopes: string[],
  tools: Tools,
  asks = true,
): Service {
  const server = `https://${host}.googleapis.com/mcp/v1`;
  return {
    id,
    name,
    description,
    server: { url: server, ...(asks && { urlWithoutQuestions: `${server}self` }) },
    signIn: {
      oauth: {
        authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
        tokenUrl: 'https://oauth2.googleapis.com/token',
        revokeUrl: 'https://oauth2.googleapis.com/revoke',
        scopes: scopes.map((scope) => `https://www.googleapis.com/auth/${scope}`),
        params: { access_type: 'offline', prompt: 'consent' },
        client: 'google',
        setupUrl:
          'https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=desktop&isAgent=true',
      },
    },
    tools,
  };
}

export const gmail = google(
  'gmail',
  'Gmail',
  'Reads, sorts, drafts and sends mail.',
  'gmailmcp',
  ['gmail.readonly', 'gmail.compose', 'gmail.modify'],
  {
    ...all(['get_draft', 'get_message', 'get_thread', 'list_drafts', 'search_threads'], others),
    ...all(['list_filters', 'list_labels'], read),
    ...all(['create_draft', 'update_draft'], { effect: 'draft' }),
    ...all(
      [
        'create_label',
        'update_label',
        'label_message',
        'label_thread',
        'unlabel_message',
        'unlabel_thread',
        'update_message_labels',
        'unmark_message_spam',
        'unmark_thread_spam',
        'untrash_message',
        'untrash_thread',
      ],
      change,
    ),
    ...all(
      [
        'trash_message',
        'trash_thread',
        'mark_message_spam',
        'mark_thread_spam',
        // These two move mail to the bin or to spam.
        'apply_sensitive_message_label',
        'apply_sensitive_thread_label',
      ],
      remove,
    ),
    send_message: {
      effect: 'send',
      recipients: {
        from: ['to', 'cc', 'bcc'],
        unless: ['draftId', 'replyToMessageId', 'replyThreadId'],
        other: ['draftId', 'replyToMessageId', 'replyThreadId'],
      },
    },
    reply: {
      effect: 'send',
      recipients: {
        from: ['to', 'cc', 'bcc'],
        needs: ['to'],
        unless: ['replyAll'],
        other: ['messageId'],
      },
    },
    forward: {
      effect: 'send',
      recipients: { from: ['to', 'cc', 'bcc'], needs: ['to'], other: ['messageId'] },
    },
    // It can delete or forward mail that comes later.
    create_filter: { effect: 'run' },
  },
);

/** The guests of an event that is already there are told, and its arguments do not name them. */
const tellsGuests = { unless: ['eventId'], other: ['eventId'] };

export const googleCalendar = google(
  'google-calendar',
  'Google Calendar',
  'Reads your calendars, finds a free time, and makes and changes events.',
  'calendarmcp',
  [
    'calendar.calendarlist.readonly',
    'calendar.events.freebusy',
    'calendar.events.readonly',
    'calendar.events',
  ],
  {
    ...all(['get_event', 'list_calendars', 'list_events', 'search_events', 'suggest_time'], others),
    create_event: {
      effect: 'send',
      alone: 'change',
      recipients: { from: ['attendees', 'attendeeEmails'] },
    },
    update_event: {
      effect: 'send',
      recipients: {
        from: ['addedAttendees', 'addedAttendeeEmails', 'removedAttendeeEmails'],
        ...tellsGuests,
      },
    },
    respond_to_event: { effect: 'send', recipients: { from: [], ...tellsGuests } },
    delete_event: remove,
  },
);

/** Someone who follows the file is told, and its arguments do not say who. */
const tellsFollowers = { from: [], unless: ['fileId'], other: ['fileId'] };

export const googleDrive = google(
  'google-drive',
  'Google Drive',
  'Finds, reads, makes and shares files.',
  'drivemcp',
  ['drive.readonly', 'drive.file'],
  {
    ...all(
      [
        'download_file_content',
        'get_file_metadata',
        'get_file_permissions',
        'get_shared_drive_metadata',
        'list_file_revisions',
        'list_recent_files',
        'list_shared_drives',
        'read_file_content',
        'search_files',
      ],
      others,
    ),
    // The older content stays in the file's history.
    ...all(['copy_file', 'create_file', 'upload_file_revision'], change),
    ...all(['add_comment_reply', 'resolve_comment_thread'], { effect: 'post' }),
    request_access: { effect: 'send', recipients: tellsFollowers },
    share_file: {
      effect: 'send',
      recipients: {
        from: ['emailAddress'],
        needs: ['emailAddress'],
        unless: ['chatSpaceId', 'permissionId'],
        other: ['chatSpaceId', 'permissionId'],
      },
    },
    trash_file: remove,
    // It can move a file to a shared folder, and change what others may do with it.
    update_file: { effect: 'run' },
  },
);

export const googleDocs = google(
  'google-docs',
  'Google Docs',
  'Reads and edits documents.',
  'docsmcp',
  ['drive.readonly', 'drive.file', 'documents.readonly', 'documents'],
  { read_doc: others, update_doc: change },
);

export const googleSheets = google(
  'google-sheets',
  'Google Sheets',
  'Reads and edits spreadsheets.',
  'sheetsmcp',
  ['drive.readonly', 'drive.file', 'spreadsheets.readonly', 'spreadsheets'],
  {
    ...all(['get_spreadsheet', 'get_values'], others),
    ...all(
      [
        'append_values',
        'batch_clear_values',
        'copy_sheet_to_another_spreadsheet',
        'insert_dimension',
        'update_formulas',
        'update_spreadsheet',
        'update_values',
      ],
      change,
    ),
  },
);

export const googleSlides = google(
  'google-slides',
  'Google Slides',
  'Reads and edits presentations.',
  'slidesmcp',
  ['drive.readonly', 'drive.file', 'presentations.readonly', 'presentations'],
  {
    ...all(['read_presentation', 'read_slide_page', 'read_slide_page_thumbnail'], others),
    update_presentation: change,
  },
);

export const googleTasks = google(
  'google-tasks',
  'Google Tasks',
  'Reads, adds, moves and completes your tasks.',
  'tasksmcp',
  ['tasks.readonly', 'tasks'],
  {
    // Others can give you a task from a document or a chat.
    ...all(['get_task', 'list_tasks'], others),
    list_task_lists: read,
    ...all(
      [
        'complete_task',
        'create_task',
        'create_task_list',
        'move_task',
        'uncomplete_task',
        'undelete_task',
        'update_task',
        'update_task_list',
      ],
      change,
    ),
    delete_task: remove,
  },
);

export const googleContacts = google(
  'google-contacts',
  'Google Contacts',
  'Finds people and their addresses.',
  'people',
  ['directory.readonly', 'userinfo.profile', 'contacts.readonly'],
  { get_user_profile: read, ...all(['search_contacts', 'search_directory_people'], others) },
  false,
);

export const googleServices: Service[] = [
  gmail,
  googleCalendar,
  googleDrive,
  googleDocs,
  googleSheets,
  googleSlides,
  googleTasks,
  googleContacts,
];
