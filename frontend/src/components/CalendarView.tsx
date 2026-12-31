import { useState } from 'react';
import { AlertTriangle, Clock } from 'lucide-react';
import {
  addMonths,
  longDateLabel,
  monthGridDates,
  monthHasTasks,
  monthLabel,
  parseIsoDate,
  spanClassFor,
  taskHasDate,
  tasksOnDate,
  WEEKDAY_SHORT_ID,
} from '../lib/calendar';
import { dueBadge, todayWIB } from '../lib/date';
import { PRIORITY_LABEL, type Task } from '../lib/types';
import { useIsMobile } from '../hooks/useIsMobile';
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon } from './Icons';

interface CalendarViewProps {
  tasks: Task[];
  offline: boolean;
  canAddTask: boolean;
  onOpenTask: (task: Task) => void;
  onAddTask: (dueDate: string) => void;
}

function dateRangeText(task: Task): string {
  if (task.start_date && task.due_date) return `${task.start_date} – ${task.due_date}`;
  return task.due_date ?? task.start_date ?? 'Tanpa tanggal';
}

function DueMark({ task }: { task: Task }) {
  const badge = dueBadge(task);
  if (!badge) return null;
  return (
    <span className="cal-ev-urgent" data-tone={badge === 'Terlambat' ? 'danger' : 'warning'}>
      {badge === 'Terlambat' ? (
        <AlertTriangle size={11} strokeWidth={1.9} aria-hidden="true" />
      ) : (
        <Clock size={11} strokeWidth={1.9} aria-hidden="true" />
      )}
      {badge}
    </span>
  );
}

export function CalendarView({ tasks, offline, canAddTask, onOpenTask, onAddTask }: CalendarViewProps) {
  const isMobile = useIsMobile();
  const today = todayWIB();
  const [month, setMonth] = useState(() => today.slice(0, 7));
  const [selectedDate, setSelectedDate] = useState(today);
  const [expandedDate, setExpandedDate] = useState<string | null>(null);

  const cells = monthGridDates(month);
  const unscheduled = tasks.filter((task) => !taskHasDate(task));
  const monthEmpty = !monthHasTasks(tasks, month);

  const goPrev = () => {
    setMonth((current) => addMonths(current, -1));
    setExpandedDate(null);
  };
  const goNext = () => {
    setMonth((current) => addMonths(current, 1));
    setExpandedDate(null);
  };
  const goToday = () => {
    setMonth(today.slice(0, 7));
    setSelectedDate(today);
    setExpandedDate(null);
  };
  const selectDate = (iso: string) => {
    setSelectedDate(iso);
    setMonth(iso.slice(0, 7));
    setExpandedDate(null);
  };

  const toolbar = (
    <div className="calendar-toolbar">
      <div className="calendar-nav-group">
        <button type="button" className="btn-cal-nav" aria-label="Bulan sebelumnya" onClick={goPrev}>
          <ChevronLeftIcon size={14} />
        </button>
        <h2 className="calendar-month-title">{monthLabel(month)}</h2>
      </div>
      <div className="calendar-nav-group">
        <button type="button" className="btn-cal-today" onClick={goToday}>
          Hari ini
        </button>
        <button type="button" className="btn-cal-nav" aria-label="Bulan berikutnya" onClick={goNext}>
          <ChevronRightIcon size={14} />
        </button>
      </div>
    </div>
  );

  const weekdays = (
    <div className="cal-weekdays" aria-hidden="true">
      {WEEKDAY_SHORT_ID.map((day) => (
        <div className="cal-weekday" key={day}>
          {day}
        </div>
      ))}
    </div>
  );

  const unscheduledBlock = (
    <aside className="calendar-unscheduled" aria-label="Tugas tanpa tanggal">
      <div className="unscheduled-head">
        <h3 className="unscheduled-title">Tanpa tanggal ({unscheduled.length})</h3>
      </div>
      <div className="unscheduled-list">
        {unscheduled.length === 0 ? (
          <p className="detail-empty">Semua tugas aktif sudah memiliki tanggal.</p>
        ) : (
          unscheduled.map((task) => (
            <button
              key={task.id}
              type="button"
              className="unscheduled-item"
              onClick={() => onOpenTask(task)}
            >
              <span className="unscheduled-item-title">{task.title}</span>
              <span className="card-meta-strip">
                <span className="priority-badge" data-priority={task.priority}>
                  <span className="badge-dot" aria-hidden="true" />
                  {PRIORITY_LABEL[task.priority]}
                </span>
                <DueMark task={task} />
              </span>
            </button>
          ))
        )}
      </div>
    </aside>
  );

  if (isMobile) {
    const agendaTasks = tasksOnDate(tasks, selectedDate);
    return (
      <section className="calendar-view" aria-label="Kalender Deadline">
        <div className="calendar-panel cal-mobile-panel">
          {toolbar}
          {monthEmpty && (
            <p className="cal-empty-banner" role="status">
              Tidak ada tugas terjadwal pada bulan {monthLabel(month)}.
            </p>
          )}
          {weekdays}
          <div className="cal-mini-grid">
            {cells.map((iso) => {
              const date = parseIsoDate(iso);
              const isOutside = !iso.startsWith(`${month}-`);
              const isToday = iso === today;
              const dayTasks = tasksOnDate(tasks, iso);
              const className = `cal-mini-day${isOutside ? ' is-outside' : ''}${isToday ? ' is-today' : ''}`;
              return (
                <button
                  key={iso}
                  type="button"
                  className={className}
                  aria-label={longDateLabel(iso)}
                  aria-selected={iso === selectedDate}
                  onClick={() => selectDate(iso)}
                >
                  <span>{date.getUTCDate()}</span>
                  <span className="cal-mini-dots" aria-hidden="true">
                    {dayTasks.slice(0, 3).map((task) => (
                      <span
                        key={task.id}
                        className="cal-mini-dot"
                        data-priority={task.priority}
                      />
                    ))}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="cal-agenda-section">
            <h3 className="cal-agenda-head">
              {longDateLabel(selectedDate)} · {agendaTasks.length} tugas
            </h3>
            {agendaTasks.length > 0 ? (
              agendaTasks.map((task) => (
                <button
                  key={task.id}
                  type="button"
                  className="cal-agenda-card"
                  onClick={() => onOpenTask(task)}
                >
                  <span className="cal-agenda-card-title">{task.title}</span>
                  <span className="cal-agenda-meta">
                    <span className="priority-badge" data-priority={task.priority}>
                      <span className="badge-dot" aria-hidden="true" />
                      {PRIORITY_LABEL[task.priority]}
                    </span>
                    <span className="meta-pill meta-date">
                      <CalendarIcon size={12} />
                      <span>{dateRangeText(task)}</span>
                    </span>
                    <DueMark task={task} />
                  </span>
                </button>
              ))
            ) : (
              <>
                <p className="cal-agenda-empty">
                  Tidak ada agenda tugas pada {longDateLabel(selectedDate)}.
                </p>
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  disabled={offline || !canAddTask}
                  onClick={() => onAddTask(selectedDate)}
                >
                  + Tambah Tugas
                </button>
              </>
            )}
          </div>
        </div>
        {unscheduledBlock}
      </section>
    );
  }

  return (
    <section className="calendar-view" aria-label="Kalender Deadline">
      <div className="calendar-panel cal-desktop-panel">
        {toolbar}
        {monthEmpty && (
          <p className="cal-empty-banner" role="status">
            Tidak ada tugas terjadwal pada bulan {monthLabel(month)}.
          </p>
        )}
        {weekdays}
        <div className="cal-grid">
          {cells.map((iso) => {
            const date = parseIsoDate(iso);
            const dayOfWeek = date.getUTCDay();
            const isOutside = !iso.startsWith(`${month}-`);
            const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
            const className = `cal-cell${isOutside ? ' is-outside' : ''}${
              isWeekend ? ' is-weekend' : ''
            }${iso === today ? ' is-today' : ''}`;
            const events = tasksOnDate(tasks, iso);
            const expanded = expandedDate === iso;
            const shown = expanded ? events : events.slice(0, 3);
            const hiddenCount = events.length - 3;
            return (
              <div className={className} key={iso} data-cal-date={iso}>
                <span className="cal-day-num">{date.getUTCDate()}</span>
                <div className="cal-events">
                  {shown.map((task) => (
                    <button
                      key={task.id}
                      type="button"
                      className={`cal-event-pill${spanClassFor(task, iso)}`}
                      data-priority={task.priority}
                      title={task.title}
                      onClick={() => onOpenTask(task)}
                    >
                      <span className="cal-ev-title">{task.title}</span>
                      {task.due_date === iso && dueBadge(task) ? <DueMark task={task} /> : null}
                    </button>
                  ))}
                  {hiddenCount > 0 && (
                    <button
                      type="button"
                      className="cal-more-btn"
                      onClick={() => setExpandedDate(expanded ? null : iso)}
                    >
                      {expanded ? 'Sembunyikan' : `+${hiddenCount} lainnya`}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      {unscheduledBlock}
    </section>
  );
}
