"use client";
import { useLocale } from "next-intl";
import { contactNames } from "@/lib/contact-names";
import { localizedCopy } from "@/lib/preferences";
import { relationshipFollowUpDate } from "@/lib/relationship-follow-ups";
import { CalendarSuggestionAction } from "@/components/today/RecordSuggestionAction";
import { CalendarDeleteAction } from "./CalendarDeleteAction";
import { SourceNoteLink } from "./NoteActions";
import { useManagerWorkspace } from "./ManagerWorkspaceProvider";
import { CalendarEventEditor, WorkCalendarSurface } from "./work-calendar-surface";
export function CalendarRouteSurface() {
  const manager = useManagerWorkspace();
  const nameLocale = useLocale();
  const editing = manager.workspace.calendarItems.find(item => item.id === manager.editingCalendarItemId);
  return (
    <WorkCalendarSurface
      items={manager.workspace.calendarItems}
      relationshipFollowUps={manager.workspace.contacts.flatMap(contact => {
        if (contact.status === "archived") return [];
        const date = relationshipFollowUpDate(contact.nextFollowUpAt);
        if (!date) return [];
        const name = contactNames(contact, nameLocale).primary;
        return [{ id: contact.id, date, title: localizedCopy(nameLocale, `Follow up: ${name}`, `跟进：${name}`, `フォローアップ：${name}`) }];
      })}
      undatedTasks={manager.workspace.tasks.filter(
        (task) =>
          task.status !== "done" &&
          task.status !== "dismissed" &&
          !task.deadlineDate &&
          !task.deadlineAt &&
          !task.dueAt &&
          !task.scheduledStartAt,
      )}
      onCreate={manager.startNewCalendarItem}
      onSaveDraft={async (item) => { await manager.persistWorkspaceMutation({ action: "create_calendar_item", calendarItem: item }); }}
      onEdit={manager.editCalendarItem}
      editor={(eventColors, scheme) => (
        <>
          {editing && <CalendarSuggestionAction id={editing.id} />}
          <SourceNoteLink item={editing} notes={manager.workspaceContentState === "loaded" ? manager.workspace.notes : undefined} />
          {manager.editingCalendarItemId ? <CalendarDeleteAction
            key={manager.editingCalendarItemId}
            eventId={manager.editingCalendarItemId}
            title={editing?.title ?? manager.calendarForm.title}
            locale={nameLocale}
            onDelete={(id) => manager.persistWorkspaceMutation({ action: "delete_calendar_item", calendarItemId: id })}
            onDeleted={manager.startNewCalendarItem}
          /> : null}
          <CalendarEventEditor
            value={manager.calendarForm}
            editing={Boolean(manager.editingCalendarItemId)}
            eventColors={eventColors}
            typeCategories={manager.editingCalendarItemId ? undefined : scheme.categories}
            onChange={(field, value) =>
              manager.setCalendarForm((current) => ({
                ...current,
                [field]: value,
              }))
            }
            onSubmit={manager.createCalendarItem}
          />
        </>
      )}
    />
  );
}
