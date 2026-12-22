import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Copy, Loader2, RotateCcw, Send, X } from 'lucide-react';
import { useSchedulerStore } from '../store/useSchedulerStore';
import { diagnose } from '../core/assistant/diagnostics';
import { getSuggestedSamples } from '../core/nlp/lexicon';
import { getDatasetSchoolMeta } from '../core/schoolMeta';
import { formatMinutes } from '../core/parser/weekTimeParser';
import { clearNlpMisses, loadNlpMisses } from '../core/assistant/assistantEngine';
import { ProposalCard } from './ProposalCard';

export function AssistantDrawerBody() {
  const dataset = useSchedulerStore((s) => s.dataset);
  const chatMessages = useSchedulerStore((s) => s.chatMessages);
  const suggestedSamples = useMemo(() => getSuggestedSamples(dataset), [dataset]);
  const preview = useSchedulerStore((s) => s.preview);
  const setPreview = useSchedulerStore((s) => s.setPreview);
  const applyProposal = useSchedulerStore((s) => s.applyProposal);
  const applyConflictFix = useSchedulerStore((s) => s.applyConflictFix);
  const removeChatChip = useSchedulerStore((s) => s.removeChatChip);
  const applyChatChoice = useSchedulerStore((s) => s.applyChatChoice);
  const resetChat = useSchedulerStore((s) => s.resetChat);
  const showToast = useSchedulerStore((s) => s.showToast);

  const [samplesOpen, setSamplesOpen] = useState(false);
  const sendChatCommand = useSchedulerStore((s) => s.sendChatCommand);
  const bottomRef = useRef<HTMLDivElement>(null);

  const misses = loadNlpMisses();

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatMessages.length, chatMessages[chatMessages.length - 1]?.loading]);

  const handleCopyMisses = () => {
    const list = loadNlpMisses();
    if (list.length === 0) return;
    navigator.clipboard?.writeText(list.join('\n')).catch(() => {});
    showToast(`Đã copy ${list.length} câu chưa hiểu.`);
  };

  return (
    <div className="space-y-3">
      {/* Top utility row */}
      <div className="flex items-center justify-between gap-2 text-xs">
        <button
          type="button"
          onClick={() => setSamplesOpen((v) => !v)}
          aria-expanded={samplesOpen}
          className="flex items-center gap-1 text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer font-medium"
        >
          <ChevronDown size={14} className={`transition-transform ${samplesOpen ? 'rotate-180' : ''}`} />
          Bạn có thể gõ…
        </button>
        <div className="flex items-center gap-2">
          {misses.length > 0 && (
            <button
              type="button"
              onClick={handleCopyMisses}
              title="Copy các câu trợ lý chưa hiểu để gửi góp ý"
              className="flex items-center gap-1 text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer"
            >
              <Copy size={12} />
              Chép câu chưa hiểu ({misses.length})
            </button>
          )}
          {misses.length > 0 && (
            <button
              type="button"
              onClick={() => {
                clearNlpMisses();
                showToast('Đã xóa danh sách câu chưa hiểu.');
              }}
              aria-label="Xóa danh sách câu chưa hiểu"
              className="text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer"
            >
              <X size={12} />
            </button>
          )}
          {chatMessages.length > 1 && (
            <button
              type="button"
              onClick={resetChat}
              className="flex items-center gap-1 text-[var(--link)] hover:underline cursor-pointer"
            >
              <RotateCcw size={12} />
              Làm mới
            </button>
          )}
        </div>
      </div>

      {/* Collapsible example sentences */}
      {samplesOpen && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--background)] p-3 space-y-2.5 text-xs">
          {suggestedSamples.map((g) => (
            <div key={g.group} className="space-y-1">
              <div className="font-semibold text-[var(--muted-foreground)]">{g.group}</div>
              <div className="flex flex-wrap gap-1.5">
                {g.items.map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => {
                      sendChatCommand(item);
                      setSamplesOpen(false);
                    }}
                    className="px-2 py-1 rounded-lg border border-[var(--border-strong)] bg-[var(--card)] hover:bg-[var(--secondary)] text-left cursor-pointer"
                  >
                    {item}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Messages */}
      <div className="space-y-2.5">
        {chatMessages.map((m) =>
          m.role === 'user' ? (
            <div
              key={m.id}
              className="ml-8 p-2.5 rounded-xl rounded-br-sm bg-[var(--primary)] text-[var(--primary-foreground)] text-[13.5px] leading-relaxed"
            >
              {m.text}
            </div>
          ) : (
            <div
              key={m.id}
              className="p-3 rounded-xl rounded-bl-sm border border-[var(--border)] bg-[var(--background)] space-y-2.5 text-[13.5px]"
            >
              <div className="flex items-start gap-2">
                {m.loading && <Loader2 size={15} className="animate-spin text-[var(--primary)] shrink-0 mt-0.5" />}
                <p className="m-0 leading-relaxed">{m.text}</p>
              </div>

              {/* Removable understood chips */}
              {m.chips && m.chips.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {m.chips.map((c, idx) => (
                    <span
                      key={`${m.id}-chip-${idx}`}
                      className={`chip h-7 pl-2.5 ${c.removed ? 'chip-neutral line-through opacity-60 pr-2.5' : 'chip-primary pr-1 gap-1'}`}
                    >
                      <span>{c.label}</span>
                      {!c.removed && (
                        <button
                          type="button"
                          onClick={() => removeChatChip(m.id, idx)}
                          aria-label={`Bỏ điều kiện ${c.label}`}
                          title="Bỏ điều kiện này"
                          className="w-5 h-5 rounded-full grid place-items-center hover:bg-black/10 cursor-pointer"
                        >
                          <X size={11} />
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              )}

              {m.note && (
                <p className="m-0 text-xs text-[var(--muted-foreground)] italic">{m.note}</p>
              )}

              {/* Clarify choices */}
              {m.clarify && (
                <div className="flex flex-wrap gap-1.5">
                  {m.clarify.options.map((opt, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => applyChatChoice(opt)}
                      className="btn btn-secondary h-8 px-3 text-xs"
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}

              {/* Proposal cards */}
              {m.proposals && m.proposals.length > 0 && (
                <div className="space-y-2">
                  {m.proposals.map((p) => (
                    <ProposalCard
                      key={p.id}
                      proposal={p}
                      isPreviewing={preview?.proposal.id === p.id}
                      onPreview={(prop) => setPreview(preview?.proposal.id === prop.id ? null : prop)}
                      onApply={applyProposal}
                    />
                  ))}
                </div>
              )}

              {/* Conflict relaxation suggestions */}
              {m.conflictSuggestions && m.conflictSuggestions.length > 0 && (
                <div className="space-y-1.5">
                  {m.conflictSuggestions.slice(0, 3).map((sg) => (
                    <div
                      key={sg.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--card)] px-2.5 py-2 text-xs"
                    >
                      <span className="min-w-0 truncate font-medium">{sg.title}</span>
                      <button
                        type="button"
                        onClick={() => applyConflictFix(sg.fix)}
                        className="btn btn-secondary h-7 px-2.5 text-xs shrink-0"
                      >
                        {sg.actionLabel}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )
        )}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}

export function AssistantDrawerFooter({ input, setInput }: { input: string; setInput: (v: string) => void }) {
  const dataset = useSchedulerStore((s) => s.dataset);
  const sendChatCommand = useSchedulerStore((s) => s.sendChatCommand);
  const runFixIssue = useSchedulerStore((s) => s.runFixIssue);
  const results = useSchedulerStore((s) => s.results);
  const currentIdx = useSchedulerStore((s) => s.currentIdx);
  const constraints = useSchedulerStore((s) => s.constraints);
  const weights = useSchedulerStore((s) => s.weights);
  const selectedCourses = useSchedulerStore((s) => s.selectedCourses);
  const totalFound = useSchedulerStore((s) => s.totalFound);
  const solving = useSchedulerStore((s) => s.solving);

  const schoolMeta = useMemo(() => getDatasetSchoolMeta(dataset), [dataset]);
  const currentSchedule = results[currentIdx] || null;
  const issues = useMemo(
    () => diagnose(currentSchedule, constraints, weights, schoolMeta),
    [currentSchedule, constraints, weights, schoolMeta]
  );

  const dynamicChips = useMemo(() => {
    if (!solving && selectedCourses.length > 0 && totalFound === 0) {
      return [{ label: 'Tại sao không ra lịch?', run: () => sendChatCommand('tại sao không ra lịch') }];
    }
    const list: Array<{ label: string; run: () => void }> = [];
    for (const issue of issues.slice(0, 2)) {
      if (issue.kind === 'orphanDay') {
        const dLabel = issue.days.length === 1 ? `T${issue.days[0]}` : 'ngày lẻ';
        list.push({ label: `Xử lý ngày lẻ ${dLabel}`, run: () => void runFixIssue(issue) });
      } else if (issue.kind === 'kip1') {
        list.push({ label: `Thử né ${schoolMeta.earlySlotLabel}`, run: () => void runFixIssue(issue) });
      } else {
        list.push({ label: `Sửa: ${issue.title.slice(0, 22)}`, run: () => void runFixIssue(issue) });
      }
    }
    if (list.length === 0) {
      return [
        { label: 'Nghỉ thứ 7', run: () => sendChatCommand('nghỉ thứ 7') },
        { label: 'Đi học 3 ngày', run: () => sendChatCommand('đi học 3 ngày') },
        { label: `Né ${schoolMeta.earlySlotLabel}`, run: () => sendChatCommand(`né ${schoolMeta.earlySlotLabel}`) },
      ];
    }
    return list;
  }, [issues, solving, selectedCourses.length, totalFound, sendChatCommand, runFixIssue, schoolMeta]);

  const send = (text: string) => {
    if (!text.trim()) return;
    sendChatCommand(text);
    setInput('');
  };

  return (
    <div className="space-y-2.5 text-sm">
      <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
        {dynamicChips.map((chip) => (
          <button
            key={chip.label}
            type="button"
            onClick={chip.run}
            className="h-8 px-3 rounded-full border border-[var(--border-strong)] bg-[var(--card)] hover:bg-[var(--secondary)] cursor-pointer whitespace-nowrap text-[13px]"
          >
            {chip.label}
          </button>
        ))}
      </div>
      <div className="flex gap-1.5">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') send(input);
          }}
          placeholder={`VD: đi học 3 ngày và về trước ${formatMinutes(schoolMeta.afternoonEndMin)}...`}
          className="field flex-1 min-w-0"
        />
        <button
          type="button"
          onClick={() => send(input)}
          aria-label="Gửi"
          className="btn btn-primary shrink-0 px-3"
        >
          <Send size={15} aria-hidden="true" />
          <span className="hidden sm:inline">Gửi</span>
        </button>
      </div>
    </div>
  );
}
