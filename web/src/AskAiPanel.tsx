import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Send,
  RotateCcw,
  MapPin,
  Database,
  ExternalLink,
  Newspaper,
  Activity,
} from 'lucide-react';
import { api, formatThaiDateTime, type AiCitation, type AiChatTurn } from './api';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  provinceLabel?: string;
  citations?: AiCitation[];
  followUps?: string[];
  generatedAt?: string;
  isError?: boolean;
}

interface AskAiPanelProps {
  messages: ChatMessage[];
  onMessagesChange: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  selectedProvince: string;
  provinceDisplayName: string;
  formatProvShort: (slug: string) => string;
  onOpenDatasetById: (datasetId: string, fallbackTitle?: string) => void;
  pendingPrompt?: string | null;
  onConsumePendingPrompt?: () => void;
}

function renderInline(text: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^\s)]+\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(<strong key={`b-${keyIdx++}`}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('*') && token.endsWith('*') && token.length > 2) {
      parts.push(<em key={`i-${keyIdx++}`}>{token.slice(1, -1)}</em>);
    } else if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(
        <code key={`c-${keyIdx++}`} className="ai-inline-code">
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('[')) {
      const linkMatch = token.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
      if (linkMatch) {
        parts.push(
          <a
            key={`a-${keyIdx++}`}
            className="ai-inline-link"
            href={linkMatch[2]}
            target="_blank"
            rel="noopener noreferrer"
          >
            {linkMatch[1]}
          </a>
        );
      } else {
        parts.push(token);
      }
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

function SafeMarkdown({ content }: { content: string }) {
  const blocks = useMemo(() => {
    const lines = String(content || '').replace(/\r\n/g, '\n').split('\n');
    const nodes: React.ReactNode[] = [];
    let bulletItems: string[] = [];
    let numberedItems: string[] = [];
    let keyIdx = 0;

    const flushLists = () => {
      if (bulletItems.length > 0) {
        nodes.push(
          <ul key={`ul-${keyIdx++}`} className="ai-md-list">
            {bulletItems.map((item, idx) => (
              <li key={idx}>{renderInline(item)}</li>
            ))}
          </ul>
        );
        bulletItems = [];
      }
      if (numberedItems.length > 0) {
        nodes.push(
          <ol key={`ol-${keyIdx++}`} className="ai-md-list ai-md-ol">
            {numberedItems.map((item, idx) => (
              <li key={idx}>{renderInline(item)}</li>
            ))}
          </ol>
        );
        numberedItems = [];
      }
    };

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) {
        flushLists();
        continue;
      }

      if (/^[-*_]{3,}$/.test(line)) {
        flushLists();
        nodes.push(<hr key={`hr-${keyIdx++}`} className="ai-md-hr" />);
        continue;
      }

      if (line.startsWith('### ')) {
        flushLists();
        nodes.push(
          <h4 key={`h-${keyIdx++}`} className="ai-md-heading">
            {renderInline(line.slice(4))}
          </h4>
        );
        continue;
      }

      if (line.startsWith('## ')) {
        flushLists();
        nodes.push(
          <h4 key={`h-${keyIdx++}`} className="ai-md-heading">
            {renderInline(line.slice(3))}
          </h4>
        );
        continue;
      }

      const bulletMatch = line.match(/^[-*•]\s+(.*)$/);
      if (bulletMatch) {
        if (numberedItems.length > 0) flushLists();
        bulletItems.push(bulletMatch[1]);
        continue;
      }

      const numMatch = line.match(/^\d+\.\s+(.*)$/);
      if (numMatch) {
        if (bulletItems.length > 0) flushLists();
        numberedItems.push(numMatch[1]);
        continue;
      }

      flushLists();
      nodes.push(
        <p key={`p-${keyIdx++}`} className="ai-md-p">
          {renderInline(line)}
        </p>
      );
    }

    flushLists();
    return nodes;
  }, [content]);

  return <div className="ai-md">{blocks}</div>;
}

export function AskAiPanel({
  messages,
  onMessagesChange,
  selectedProvince,
  provinceDisplayName,
  formatProvShort,
  onOpenDatasetById,
  pendingPrompt,
  onConsumePendingPrompt,
}: AskAiPanelProps) {
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const consumedPromptRef = useRef<string | null>(null);
  const sendingRef = useRef(false);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  const starterQuestions = useMemo(() => {
    if (selectedProvince === 'bangkok') {
      return [
        'สรุปจัดซื้อจัดจ้าง e-GP และโครงการมูลค่าสูงสุดในกรุงเทพมหานคร',
        'สรุปจัดซื้อจัดจ้าง กทม. หน่วยงานไหนและผู้รับจ้างรายใดมูลค่าสูงสุด',
        'ปัญหาเมือง กทม. ล่าสุดใน Traffy Fondue มีอะไรบ้าง',
        'สถิตินักท่องเที่ยวและรายได้ท่องเที่ยว กทม. ปี 2568–2569',
      ];
    }
    if (selectedProvince === 'phuket') {
      return [
        'สรุปจัดซื้อจัดจ้าง e-GP และโครงการมูลค่าสูงสุดในจังหวัดภูเก็ต',
        'สถิตินักท่องเที่ยวและรายได้ท่องเที่ยวจังหวัดภูเก็ต ปี 2568–2569',
        'ปัญหาเมืองภูเก็ตใน Traffy Fondue ล่าสุดมีอะไรบ้าง',
        'ฝุ่น PM2.5 และสภาพอากาศจังหวัดภูเก็ตวันนี้',
      ];
    }
    if (selectedProvince === 'songkhla') {
      return [
        'สรุปจัดซื้อจัดจ้าง e-GP และโครงการมูลค่าสูงสุดในจังหวัดสงขลา',
        'สถิตินักท่องเที่ยวและรายได้ท่องเที่ยวจังหวัดสงขลา ปี 2568–2569',
        'รายงานแจ้งปัญหาหาดใหญ่–สงขลาใน Traffy Fondue ล่าสุด',
        'ระดับน้ำท่า ฝน และสภาพอากาศจังหวัดสงขลา',
      ];
    }
    if (selectedProvince !== 'all') {
      return [
        `สรุปจัดซื้อจัดจ้าง e-GP และโครงการมูลค่าสูงสุดใน${provinceDisplayName}`,
        `สถิตินักท่องเที่ยวและรายได้ท่องเที่ยว${provinceDisplayName} ปี 2568–2569`,
        `งบประมาณแผ่นดินปี 2570 ที่ระบุ${provinceDisplayName}มีอะไรบ้าง`,
        `${provinceDisplayName}มีกี่อำเภอ มีอำเภออะไรบ้าง`,
      ];
    }
    return [
      'สรุปจัดซื้อจัดจ้างภาครัฐ e-GP 77 จังหวัด จังหวัดไหนมูลค่าสัญญาสูงสุด',
      'โครงการ e-bidding ที่มีผู้เสนอราคารายเดียว มูลค่าสูงสุดมีอะไรบ้าง',
      'งบประมาณแผ่นดินปี 2570 กระทรวงไหนได้มากที่สุด 5 อันดับแรก',
      'สรุปจัดซื้อจัดจ้าง กทม. หน่วยงานไหนและผู้รับจ้างรายใดมูลค่าสูงสุด',
      'ราชกิจจานุเบกษา ประเภท ก ปี 2569 ล่าสุดมีกฎหมายอะไรบ้าง',
      'ผลการลงมติและร่างกฎหมายล่าสุดในรัฐสภามีอะไรบ้าง',
    ];
  }, [selectedProvince, provinceDisplayName]);

  const resizeTextarea = (el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
    el.style.overflowY = el.scrollHeight > 128 ? 'auto' : 'hidden';
  };

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, sending]);

  const sendQuestion = async (rawQuestion: string) => {
    const q = rawQuestion.trim();
    if (!q || sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setInput('');
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: q,
    };

    const historyTurns: AiChatTurn[] = messagesRef.current
      .filter((m) => !m.isError)
      .slice(-6)
      .map((m) => ({ role: m.role, content: m.content }));

    onMessagesChange((prev) => [...prev, userMsg]);

    try {
      const res = await api.ask({
        message: q,
        province: selectedProvince,
        history: historyTurns,
      });

      const assistantMsg: ChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        content: res.answer,
        provinceLabel: res.province_label,
        citations: res.citations,
        followUps: res.follow_ups,
        generatedAt: res.generated_at,
      };
      onMessagesChange((prev) => [...prev, assistantMsg]);
    } catch (err) {
      const errText = err instanceof Error ? err.message : 'ไม่สามารถติดต่อระบบได้';
      onMessagesChange((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          content: `ขออภัย เกิดข้อผิดพลาด: ${errText}`,
          isError: true,
        },
      ]);
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  useEffect(() => {
    if (!pendingPrompt || !pendingPrompt.trim()) {
      consumedPromptRef.current = null;
      return;
    }
    if (consumedPromptRef.current === pendingPrompt) return;
    consumedPromptRef.current = pendingPrompt;
    onConsumePendingPrompt?.();
    sendQuestion(pendingPrompt);
  }, [pendingPrompt]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    sendQuestion(input);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendQuestion(input);
    }
  };

  const lastAssistantId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'assistant' && !messages[i].isError) {
        return messages[i].id;
      }
    }
    return null;
  }, [messages]);

  return (
    <section className="ai-panel" aria-label="ถาม AI ข้อมูลภาครัฐ">
      <div className="ai-header">
        <div className="ai-header-main">
          <div className="ai-avatar" aria-hidden="true">
            <Bot size={18} />
          </div>
          <div className="ai-header-text">
            <h2>ถาม AI ข้อมูลภาครัฐ</h2>
            <p className="ai-header-sub">
              ตอบจากข้อมูลจริงในระบบพร้อมลิงก์อ้างอิงและเวลาตรวจวัดล่าสุด
            </p>
          </div>
        </div>
        <div className="ai-header-actions">
          <span className="province-chip">
            <MapPin size={12} />
            {provinceDisplayName}
          </span>
          {messages.length > 0 && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onMessagesChange([])}
              disabled={sending}
            >
              <RotateCcw size={13} /> ล้างแชท
            </button>
          )}
        </div>
      </div>

      <div className="ai-messages">
        {messages.length === 0 ? (
          <div className="ai-welcome">
            <div className="ai-welcome-title">อยากรู้อะไรเกี่ยวกับข้อมูลรัฐ{provinceDisplayName}?</div>
            <p className="ai-welcome-desc">
              ลองแตะคำถามแนะนำด้านล่าง หรือพิมพ์คำถามเองได้ทั้งเรื่องฝุ่น PM2.5 จุดความร้อนไฟป่า
              ปริมาณน้ำเขื่อน ระดับน้ำ ฝน สภาพอากาศ Traffy Fondue กทม. ข่าวราชการ และชุดข้อมูลเปิด
            </p>
            <div className="ai-starter-grid">
              {starterQuestions.map((q) => (
                <button
                  key={q}
                  type="button"
                  className="ai-starter-chip"
                  disabled={sending}
                  onClick={() => sendQuestion(q)}
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`ai-msg ${msg.role === 'user' ? 'ai-msg-user' : 'ai-msg-assistant'} ${msg.isError ? 'is-error' : ''}`}
            >
              {msg.role === 'user' ? (
                <div className="ai-msg-text">{msg.content}</div>
              ) : (
                <>
                  <div className="ai-msg-meta">
                    <span className="ai-msg-sender">
                      <Bot size={13} /> ผู้ช่วยข้อมูลรัฐ
                    </span>
                    {msg.provinceLabel && <span className="badge badge-neutral">{msg.provinceLabel}</span>}
                    {msg.generatedAt && (
                      <span className="ai-msg-time">{formatThaiDateTime(msg.generatedAt)}</span>
                    )}
                  </div>

                  <SafeMarkdown content={msg.content} />

                  {msg.citations && msg.citations.length > 0 && (
                    <div className="ai-citations">
                      <div className="ai-citations-label">แหล่งอ้างอิง ({msg.citations.length})</div>
                      <div className="ai-citation-list">
                        {msg.citations.map((c) => {
                          const Icon =
                            c.kind === 'dataset' ? Database : c.kind === 'news' ? Newspaper : Activity;
                          const provTag =
                            c.province_slug && c.province_slug !== 'all'
                              ? formatProvShort(c.province_slug)
                              : '';

                          if (c.dataset_id) {
                            return (
                              <button
                                key={c.id}
                                type="button"
                                className="ai-citation-chip is-dataset"
                                onClick={() => onOpenDatasetById(c.dataset_id!, c.title)}
                              >
                                <Icon size={13} className="ai-citation-icon" />
                                <span className="ai-citation-body">
                                  <span className="ai-citation-title">{c.title}</span>
                                  <span className="ai-citation-sub">
                                    {provTag ? `${provTag} · ` : ''}
                                    {c.source} · แตะเพื่อดูตาราง
                                  </span>
                                </span>
                              </button>
                            );
                          }

                          if (c.url) {
                            return (
                              <a
                                key={c.id}
                                className="ai-citation-chip"
                                href={c.url}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                <Icon size={13} className="ai-citation-icon" />
                                <span className="ai-citation-body">
                                  <span className="ai-citation-title">{c.title}</span>
                                  <span className="ai-citation-sub">
                                    {c.source}
                                    {c.observed_at ? ` · ${formatThaiDateTime(c.observed_at)}` : ''}
                                  </span>
                                </span>
                                <ExternalLink size={12} className="ai-citation-ext" />
                              </a>
                            );
                          }

                          return (
                            <div key={c.id} className="ai-citation-chip">
                              <Icon size={13} className="ai-citation-icon" />
                              <span className="ai-citation-body">
                                <span className="ai-citation-title">{c.title}</span>
                                <span className="ai-citation-sub">{c.source}</span>
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {msg.id === lastAssistantId && msg.followUps && msg.followUps.length > 0 && (
                    <div className="ai-followups">
                      {msg.followUps.map((fq) => (
                        <button
                          key={fq}
                          type="button"
                          className="ai-followup-chip"
                          disabled={sending}
                          onClick={() => sendQuestion(fq)}
                        >
                          {fq}
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          ))
        )}

        {sending && (
          <div className="ai-msg ai-msg-assistant ai-typing-wrap" role="status" aria-live="polite">
            <span className="ai-msg-sender">
              <Bot size={13} /> กำลังค้นหาข้อมูลจริงและสรุปคำตอบ
            </span>
            <span className="ai-typing" aria-hidden="true">
              <span />
              <span />
              <span />
            </span>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      <form className="ai-composer" onSubmit={handleSubmit}>
        <textarea
          ref={textareaRef}
          className="ai-input"
          rows={1}
          maxLength={800}
          placeholder="ถามเรื่องฝุ่น เขื่อน ข้าว กทม. ..."
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            resizeTextarea(e.target);
          }}
          onKeyDown={handleKeyDown}
          disabled={sending}
          aria-label="พิมพ์คำถามถึง AI"
        />
        <button
          type="submit"
          className="btn btn-primary ai-send-btn"
          disabled={sending || !input.trim()}
          aria-label="ส่งคำถาม"
          title="ส่งคำถาม"
        >
          <Send size={17} />
        </button>
      </form>
    </section>
  );
}
