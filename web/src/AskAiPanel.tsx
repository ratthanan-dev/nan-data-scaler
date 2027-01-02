import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Activity,
  Bot,
  Check,
  Cloud,
  Copy,
  Database,
  ExternalLink,
  HardDrive,
  History,
  MapPin,
  Newspaper,
  Plus,
  Send,
  Share2,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { api, formatThaiDateTime, type AiCitation, type AiChatTurn, type AiToolTraceItem } from './api';
import {
  deleteUserAiSession,
  fetchUserAiSessions,
  upsertUserAiSession,
} from './firebase';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  provinceLabel?: string;
  citations?: AiCitation[];
  toolTrace?: AiToolTraceItem[];
  followUps?: string[];
  generatedAt?: string;
  mode?: 'gemini_agent' | 'groq_agent' | 'gemini' | 'groq' | 'grounded_rag';
  isStreaming?: boolean;
  isError?: boolean;
  questionPrompt?: string;
}

export interface ChatSession {
  id: string;
  title: string;
  province: string;
  updatedAt: string;
  messages: ChatMessage[];
}

const MAX_SESSIONS = 25;
const MAX_MESSAGES_PER_SESSION = 40;

function getStorageKey(user: User | null): string {
  return `govdata-ai-history:${user ? `user:${user.uid}` : 'guest'}`;
}

function loadLocalSessions(key: string): ChatSession[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((s) => s && typeof s.id === 'string' && Array.isArray(s.messages))
      .slice(0, MAX_SESSIONS);
  } catch {
    return [];
  }
}

function saveLocalSessions(key: string, sessions: ChatSession[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(sessions.slice(0, MAX_SESSIONS)));
  } catch {
    /* ignore storage quota errors */
  }
}

function buildCopyText(msg: ChatMessage): string {
  const parts = [msg.content.trim()];
  if (msg.citations && msg.citations.length > 0) {
    parts.push('');
    parts.push('แหล่งอ้างอิง:');
    for (const c of msg.citations) {
      const ref = c.url ? ` — ${c.url}` : c.dataset_id ? ` (Dataset ID: ${c.dataset_id})` : '';
      parts.push(`- ${c.title} (${c.source})${ref}`);
    }
  }
  return parts.join('\n');
}

function buildShareUrl(question: string, province: string): string {
  const url = new URL('/ask', window.location.origin);
  url.searchParams.set('q', question);
  if (province && province !== 'all') url.searchParams.set('province', province);
  return url.toString();
}

interface AskAiPanelProps {
  user?: User | null;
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

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1);
  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i += 1;
      continue;
    }
    if (ch === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|') && !trimmed.includes('-')) return false;
  const cells = splitTableRow(trimmed);
  return cells.length >= 2 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function parseTableAlignments(line: string): Array<'left' | 'center' | 'right'> {
  return splitTableRow(line).map((c) => {
    const left = c.startsWith(':');
    const right = c.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    return 'left';
  });
}

function AiCodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard.writeText(code).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="ai-md-codewrap">
      <div className="ai-md-codehead">
        <span className="ai-md-codelang">{language || 'code'}</span>
        <button type="button" className="ai-md-copybtn" onClick={handleCopy}>
          {copied ? <Check size={12} /> : <Copy size={12} />}
          {copied ? 'คัดลอกแล้ว' : 'คัดลอก'}
        </button>
      </div>
      <pre className="ai-md-pre">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function SafeMarkdown({ content, isStreaming }: { content: string; isStreaming?: boolean }) {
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

    for (let i = 0; i < lines.length; i++) {
      const rawLine = lines[i];

      // 1. Fenced code block (```lang ... ```) — handles unclosed blocks while streaming
      const fenceMatch = rawLine.match(/^\s*```([a-zA-Z0-9_+-]*)\s*$/);
      if (fenceMatch) {
        flushLists();
        const language = fenceMatch[1] || '';
        const codeLines: string[] = [];
        let j = i + 1;
        while (j < lines.length && !/^\s*```\s*$/.test(lines[j])) {
          codeLines.push(lines[j]);
          j += 1;
        }
        nodes.push(
          <AiCodeBlock key={`code-${keyIdx++}`} language={language} code={codeLines.join('\n')} />
        );
        i = j;
        continue;
      }

      const line = rawLine.trim();
      if (!line) {
        flushLists();
        continue;
      }

      // 2. GFM Markdown table (header + separator + body rows)
      if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
        flushLists();
        const headers = splitTableRow(rawLine);
        const aligns = parseTableAlignments(lines[i + 1]);
        const bodyRows: string[][] = [];
        let j = i + 2;
        while (j < lines.length) {
          const rowRaw = lines[j];
          const rowTrim = rowRaw.trim();
          if (
            !rowTrim ||
            !rowTrim.includes('|') ||
            /^\s*```/.test(rowRaw) ||
            /^#{1,4}\s+/.test(rowTrim)
          ) {
            break;
          }
          const parsed = splitTableRow(rowRaw);
          const normalized = headers.map((_, colIdx) => parsed[colIdx] ?? '');
          bodyRows.push(normalized);
          j += 1;
        }
        nodes.push(
          <div key={`tbl-${keyIdx++}`} className="table-wrap ai-md-table-wrap">
            <table className="ai-md-table">
              <thead>
                <tr>
                  {headers.map((h, colIdx) => (
                    <th
                      key={colIdx}
                      style={aligns[colIdx] && aligns[colIdx] !== 'left' ? { textAlign: aligns[colIdx] } : undefined}
                    >
                      {renderInline(h)}
                    </th>
                  ))}
                </tr>
              </thead>
              {bodyRows.length > 0 && (
                <tbody>
                  {bodyRows.map((row, rowIdx) => (
                    <tr key={rowIdx}>
                      {row.map((cell, colIdx) => (
                        <td
                          key={colIdx}
                          style={
                            aligns[colIdx] && aligns[colIdx] !== 'left'
                              ? { textAlign: aligns[colIdx] }
                              : undefined
                          }
                        >
                          {renderInline(cell)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              )}
            </table>
          </div>
        );
        i = j - 1;
        continue;
      }

      if (/^[-*_]{3,}$/.test(line)) {
        flushLists();
        nodes.push(<hr key={`hr-${keyIdx++}`} className="ai-md-hr" />);
        continue;
      }

      const headingMatch = line.match(/^#{1,4}\s+(.*)$/);
      if (headingMatch) {
        flushLists();
        nodes.push(
          <h4 key={`h-${keyIdx++}`} className="ai-md-heading">
            {renderInline(headingMatch[1])}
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

  return (
    <div className="ai-md">
      {blocks}
      {isStreaming && <span className="ai-stream-cursor" aria-hidden="true" />}
    </div>
  );
}

const MODE_LABELS: Record<string, string> = {
  gemini_agent: 'Gemini Agent',
  groq_agent: 'Groq Agent',
  gemini: 'Gemini Stream',
  groq: 'Groq Stream',
  grounded_rag: 'Grounded RAG',
};

export function AskAiPanel({
  user = null,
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
  const [streamStage, setStreamStage] = useState<string>('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string>(() => `s-${Date.now()}`);
  const [actionFeedback, setActionFeedback] = useState<string>('');

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const consumedPromptRef = useRef<string | null>(null);
  const sendingRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const cloudSyncTimerRef = useRef<number | null>(null);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  const storageKey = useMemo(() => getStorageKey(user), [user]);

  // Load sessions from localStorage (+ merge cloud sessions when signed in)
  useEffect(() => {
    const local = loadLocalSessions(storageKey);
    setSessions(local);
    if (!user) return;
    let cancelled = false;
    fetchUserAiSessions(user.uid).then((cloudRows) => {
      if (cancelled || cloudRows.length === 0) return;
      setSessions((prev) => {
        const mergedMap = new Map<string, ChatSession>();
        for (const s of prev) mergedMap.set(s.id, s);
        for (const row of cloudRows) {
          const existing = mergedMap.get(row.session_id);
          const rowTime = Date.parse(row.updated_at) || 0;
          const prevTime = existing ? Date.parse(existing.updatedAt) || 0 : -1;
          if (!existing || rowTime > prevTime) {
            mergedMap.set(row.session_id, {
              id: row.session_id,
              title: row.title || 'บทสนทนา',
              province: row.province || 'all',
              updatedAt: row.updated_at,
              messages: Array.isArray(row.messages) ? (row.messages as ChatMessage[]) : [],
            });
          }
        }
        const sorted = [...mergedMap.values()]
          .sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0))
          .slice(0, MAX_SESSIONS);
        saveLocalSessions(storageKey, sorted);
        return sorted;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [storageKey, user]);

  // Persist current session whenever completed messages change
  useEffect(() => {
    if (messages.length === 0) return;
    if (messages.some((m) => m.isStreaming)) return;

    const firstUser = messages.find((m) => m.role === 'user');
    const title = (firstUser?.content || 'บทสนทนา').trim().slice(0, 60);
    const cleanMsgs = messages.slice(-MAX_MESSAGES_PER_SESSION);
    const nowIso = new Date().toISOString();

    const updatedSession: ChatSession = {
      id: activeSessionId,
      title,
      province: selectedProvince,
      updatedAt: nowIso,
      messages: cleanMsgs,
    };

    setSessions((prev) => {
      const next = [updatedSession, ...prev.filter((s) => s.id !== activeSessionId)].slice(
        0,
        MAX_SESSIONS
      );
      saveLocalSessions(storageKey, next);
      return next;
    });

    if (user) {
      if (cloudSyncTimerRef.current) window.clearTimeout(cloudSyncTimerRef.current);
      cloudSyncTimerRef.current = window.setTimeout(() => {
        upsertUserAiSession({
          session_id: updatedSession.id,
          title: updatedSession.title,
          province: updatedSession.province,
          messages: updatedSession.messages,
        });
      }, 900);
    }
  }, [messages, activeSessionId, selectedProvince, storageKey, user]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (cloudSyncTimerRef.current) window.clearTimeout(cloudSyncTimerRef.current);
    };
  }, []);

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

  const stopStreaming = () => {
    abortRef.current?.abort();
  };

  const startNewChat = () => {
    abortRef.current?.abort();
    setActiveSessionId(`s-${Date.now()}`);
    onMessagesChange([]);
    setHistoryOpen(false);
    setStreamStage('');
  };

  const loadSession = (session: ChatSession) => {
    abortRef.current?.abort();
    setActiveSessionId(session.id);
    onMessagesChange(session.messages || []);
    setHistoryOpen(false);
  };

  const removeSession = (sessionId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSessions((prev) => {
      const next = prev.filter((s) => s.id !== sessionId);
      saveLocalSessions(storageKey, next);
      return next;
    });
    if (user) deleteUserAiSession(sessionId);
    if (sessionId === activeSessionId) {
      setActiveSessionId(`s-${Date.now()}`);
      onMessagesChange([]);
    }
  };

  const sendQuestion = async (rawQuestion: string) => {
    const q = rawQuestion.trim();
    if (!q || sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setStreamStage('retrieving');
    setInput('');
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: q,
    };
    const assistantId = `a-${Date.now() + 1}`;
    const placeholderMsg: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      isStreaming: true,
      questionPrompt: q,
    };

    const historyTurns: AiChatTurn[] = messagesRef.current
      .filter((m) => !m.isError && !m.isStreaming)
      .slice(-6)
      .map((m) => ({ role: m.role, content: m.content }));

    onMessagesChange((prev) => [...prev, userMsg, placeholderMsg]);

    const ac = new AbortController();
    abortRef.current = ac;

    try {
      await api.askStream(
        {
          message: q,
          province: selectedProvince,
          history: historyTurns,
        },
        {
          onStatus: (st) => {
            if (st?.stage) setStreamStage(st.stage);
          },
          onMeta: (meta) => {
            onMessagesChange((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      provinceLabel: meta.province_label,
                      citations: meta.citations,
                      toolTrace: meta.tool_trace,
                      followUps: meta.follow_ups,
                    }
                  : m
              )
            );
          },
          onDelta: (chunk) => {
            onMessagesChange((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, content: `${m.content}${chunk}` } : m
              )
            );
          },
          onDone: (finalRes) => {
            onMessagesChange((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      content: finalRes.answer || m.content,
                      provinceLabel: finalRes.province_label || m.provinceLabel,
                      citations: finalRes.citations || m.citations,
                      toolTrace: finalRes.tool_trace || m.toolTrace,
                      followUps: finalRes.follow_ups || m.followUps,
                      generatedAt: finalRes.generated_at,
                      mode: finalRes.mode,
                      isStreaming: false,
                    }
                  : m
              )
            );
          },
          onError: (errMsg) => {
            onMessagesChange((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      content: `ขออภัย เกิดข้อผิดพลาด: ${errMsg}`,
                      isStreaming: false,
                      isError: true,
                    }
                  : m
              )
            );
          },
        },
        ac.signal
      );

      // Ensure streaming flag is cleared when stream ends cleanly
      onMessagesChange((prev) =>
        prev.map((m) => (m.id === assistantId && m.isStreaming ? { ...m, isStreaming: false } : m))
      );
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        onMessagesChange((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  content: m.content ? m.content : 'หยุดการสร้างคำตอบแล้ว',
                  isStreaming: false,
                }
              : m
          )
        );
      } else {
        const errText = err instanceof Error ? err.message : 'ไม่สามารถติดต่อระบบได้';
        onMessagesChange((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  content: `ขออภัย เกิดข้อผิดพลาด: ${errText}`,
                  isStreaming: false,
                  isError: true,
                }
              : m
          )
        );
      }
    } finally {
      abortRef.current = null;
      sendingRef.current = false;
      setSending(false);
      setStreamStage('');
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

  const triggerFeedback = (key: string, text: string) => {
    navigator.clipboard.writeText(text).catch(() => {});
    setActionFeedback(key);
    window.setTimeout(() => setActionFeedback((prev) => (prev === key ? '' : prev)), 1800);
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
              ตอบกลับแบบเรียลไทม์จากข้อมูลจริงในระบบพร้อมลิงก์อ้างอิง
            </p>
          </div>
        </div>
        <div className="ai-header-actions">
          <span className="province-chip">
            <MapPin size={12} />
            {provinceDisplayName}
          </span>
          <span
            className="badge badge-neutral"
            title={user ? 'ประวัติแชตซิงก์กับบัญชี Google และเก็บในเครื่อง' : 'ประวัติแชตบันทึกไว้ในเบราว์เซอร์นี้'}
          >
            {user ? <Cloud size={11} /> : <HardDrive size={11} />}
            {user ? 'ซิงก์บัญชี' : 'ในเครื่อง'}
          </span>
          <button
            type="button"
            className={`btn btn-sm ${historyOpen ? 'btn-primary' : ''}`}
            onClick={() => setHistoryOpen((o) => !o)}
          >
            <History size={13} /> ประวัติ ({sessions.length})
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={startNewChat}
            disabled={messages.length === 0 && !sending}
          >
            <Plus size={13} /> แชตใหม่
          </button>
        </div>
      </div>

      {historyOpen && (
        <div className="ai-history-drawer" role="region" aria-label="ประวัติการสนทนา">
          <div className="ai-history-head">
            <strong>ประวัติการสนทนา ({sessions.length}/{MAX_SESSIONS})</strong>
            <button
              type="button"
              className="btn btn-sm btn-icon"
              onClick={() => setHistoryOpen(false)}
              aria-label="ปิดประวัติ"
            >
              <X size={14} />
            </button>
          </div>
          {sessions.length === 0 ? (
            <div className="ai-history-empty">ยังไม่มีประวัติการสนทนาที่บันทึกไว้</div>
          ) : (
            <div className="ai-history-list">
              {sessions.map((s) => (
                <div
                  key={s.id}
                  role="button"
                  tabIndex={0}
                  className={`ai-history-item ${s.id === activeSessionId ? 'active' : ''}`}
                  onClick={() => loadSession(s)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') loadSession(s);
                  }}
                >
                  <div className="ai-history-item-body">
                    <div className="ai-history-item-title">{s.title}</div>
                    <div className="ai-history-item-meta">
                      <span>{s.province === 'all' ? 'ทั่วไทย' : formatProvShort(s.province)}</span>
                      <span>{s.messages.length} ข้อความ</span>
                      <span>{formatThaiDateTime(s.updatedAt)}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-icon"
                    aria-label="ลบประวัติแชตนี้"
                    onClick={(e) => removeSession(s.id, e)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="ai-messages">
        {messages.length === 0 ? (
          <div className="ai-welcome">
            <div className="ai-welcome-title">อยากรู้อะไรเกี่ยวกับข้อมูลรัฐ{provinceDisplayName}?</div>
            <p className="ai-welcome-desc">
              ลองแตะคำถามแนะนำด้านล่าง หรือพิมพ์คำถามเองได้ทั้งเรื่อง e-GP งบประมาณ 2570 ฝุ่น PM2.5
              จุดความร้อนไฟป่า ปริมาณน้ำเขื่อน ระดับน้ำ ฝน สภาพอากาศ Traffy Fondue กฎหมาย ศาล และท่องเที่ยว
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
          messages.map((msg) => {
            const copyKey = `copy-${msg.id}`;
            const shareKey = `share-${msg.id}`;
            const canAct = msg.role === 'assistant' && !msg.isStreaming && !msg.isError && msg.content.trim().length > 0;
            const shareQuestion = msg.questionPrompt || '';

            return (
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
                        <Bot size={13} />{' '}
                        {msg.isStreaming
                          ? streamStage === 'retrieving'
                            ? 'กำลังสืบค้นข้อมูลจริง...'
                            : 'กำลังเรียบเรียงคำตอบ...'
                          : 'ผู้ช่วยข้อมูลรัฐ'}
                      </span>
                      {msg.provinceLabel && <span className="badge badge-neutral">{msg.provinceLabel}</span>}
                      {msg.mode && !msg.isStreaming && (
                        <span className="badge badge-teal">{MODE_LABELS[msg.mode] || msg.mode}</span>
                      )}
                      {msg.generatedAt && (
                        <span className="ai-msg-time">{formatThaiDateTime(msg.generatedAt)}</span>
                      )}
                    </div>

                    {msg.isStreaming && !msg.content ? (
                      <div className="ai-typing" aria-label="กำลังรอคำตอบ">
                        <span />
                        <span />
                        <span />
                      </div>
                    ) : (
                      <SafeMarkdown content={msg.content} isStreaming={msg.isStreaming} />
                    )}

                    {msg.toolTrace && msg.toolTrace.length > 0 && !msg.isStreaming && (
                      <details className="ai-tool-trace">
                        <summary>เครื่องมือที่ AI เรียกค้น ({msg.toolTrace.length} รอบ)</summary>
                        <ul>
                          {msg.toolTrace.map((tr, i) => (
                            <li key={i}>
                              <span className={`badge ${tr.ok ? 'badge-ok' : 'badge-alert'}`}>#{tr.step} {tr.tool}</span>{' '}
                              <span>{tr.summary}</span>
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}

                    {canAct && (
                      <div className="ai-msg-actions">
                        <button
                          type="button"
                          className="ai-action-btn"
                          onClick={() => triggerFeedback(copyKey, buildCopyText(msg))}
                        >
                          {actionFeedback === copyKey ? <Check size={12} /> : <Copy size={12} />}
                          {actionFeedback === copyKey ? 'คัดลอกคำตอบแล้ว' : 'คัดลอกคำตอบ'}
                        </button>
                        {shareQuestion && (
                          <button
                            type="button"
                            className="ai-action-btn"
                            onClick={() =>
                              triggerFeedback(shareKey, buildShareUrl(shareQuestion, selectedProvince))
                            }
                          >
                            {actionFeedback === shareKey ? <Check size={12} /> : <Share2 size={12} />}
                            {actionFeedback === shareKey ? 'คัดลอกลิงก์แล้ว' : 'แชร์ลิงก์คำถาม'}
                          </button>
                        )}
                      </div>
                    )}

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

                    {msg.id === lastAssistantId && !msg.isStreaming && msg.followUps && msg.followUps.length > 0 && (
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
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      <form className="ai-composer" onSubmit={handleSubmit}>
        <textarea
          ref={textareaRef}
          className="ai-input"
          rows={1}
          maxLength={800}
          placeholder="ถามเรื่อง e-GP งบ 2570 ฝุ่น เขื่อน ข่าว กทม. ..."
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            resizeTextarea(e.target);
          }}
          onKeyDown={handleKeyDown}
          disabled={sending}
          aria-label="พิมพ์คำถามถึง AI"
        />
        {sending ? (
          <button
            type="button"
            className="btn ai-send-btn ai-stop-btn"
            onClick={stopStreaming}
            aria-label="หยุดสร้างคำตอบ"
            title="หยุดสร้างคำตอบ"
          >
            <Square size={15} fill="currentColor" />
          </button>
        ) : (
          <button
            type="submit"
            className="btn btn-primary ai-send-btn"
            disabled={!input.trim()}
            aria-label="ส่งคำถาม"
            title="ส่งคำถาม"
          >
            <Send size={17} />
          </button>
        )}
      </form>
    </section>
  );
}
