-- Tabs ("boards"): a tag shown as a tab has a tab_order; null = not a tab.
alter table public.tags add column if not exists tab_order int;
-- Ask AI on specific checked items (empty = use the tag filters).
alter table public.suggestion_requests add column if not exists item_ids uuid[] not null default '{}';
-- Room for written comparisons in the AI's result note.
alter table public.suggestion_requests drop constraint if exists suggestion_requests_result_note_check;
alter table public.suggestion_requests add constraint suggestion_requests_result_note_check check (length(result_note) <= 12000);
