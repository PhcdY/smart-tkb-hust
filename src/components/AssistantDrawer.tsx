import { useEffect, useRef } from 'react';
import { useSchedulerStore } from '../store/useSchedulerStore';

export function AssistantDrawerBody() {
  const chatMessages = useSchedulerStore((s) => s.chatMessages);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatMessages.length]);

  return (
    <div className="space-y-2.5">
      {chatMessages.map((m) =>
        m.role === 'user' ? (
          <div
            key={m.id}
            className="ml-8 p-2.5 rounded-lg bg-[var(--primary)] text-[var(--primary-foreground)]"
          >
            {m.text}
          </div>
        ) : (
          <div
            key={m.id}
            className="p-3 rounded-lg border border-[var(--border)] bg-[var(--background)] space-y-2"
          >
            <p className="leading-relaxed">{m.text}</p>
            {m.tags.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {m.tags.map((t, idx) => (
                  <span
                    key={idx}
                    className="px-2 py-0.5 rounded bg-[var(--secondary)] text-[var(--secondary-foreground)] font-medium"
                  >
                    {t}
                  </span>
                ))}
              </div>
            )}
          </div>
        )
      )}
      <div ref={bottomRef} />
    </div>
  );
}

export function AssistantDrawerFooter({ input, setInput }: { input: string; setInput: (v: string) => void }) {
  const sendChatCommand = useSchedulerStore((s) => s.sendChatCommand);
  const send = (text: string) => {
    if (!text.trim()) return;
    sendChatCommand(text);
    setInput('');
  };

  return (
    <div className="space-y-2.5 text-sm">
      <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
        {['Ngủ nướng', 'Ít ngày', 'Về sớm', 'Nghỉ thứ 6'].map((chip) => (
          <button
            key={chip}
            type="button"
            onClick={() => send(chip)}
            className="h-8 px-3 rounded-full border border-[var(--border-strong)] bg-[var(--card)] hover:bg-[var(--secondary)] cursor-pointer whitespace-nowrap"
          >
            {chip}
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
          placeholder="VD: muốn ngủ nướng, nghỉ thứ 6..."
          className="field flex-1 min-w-0"
        />
        <button
          type="button"
          onClick={() => send(input)}
          className="btn btn-primary shrink-0"
        >
          Gửi
        </button>
      </div>
    </div>
  );
}
