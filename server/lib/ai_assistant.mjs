import { resolveProvinceScope } from './ai/province_scope.mjs';
import { detectIntents } from './ai/intents.mjs';
import { createEmptyContext, retrieveContext } from './ai/retrieval.mjs';
import { buildCitations, buildFollowUps } from './ai/citations.mjs';
import { synthesizeGroundedThai } from './ai/synthesizer.mjs';
import {
  synthesizeWithLlmProviders,
  synthesizeWithLlmProvidersStream,
} from './ai/llm_pool.mjs';
import { runAgenticLoop } from './ai/agent_loop.mjs';

export { checkAskRateLimit } from './ai/rate_limit_cache.mjs';
export {
  formatProvinceLabel,
  formatProvinceShort,
  resolveProvinceScope,
} from './ai/province_scope.mjs';
export {
  detectIntents,
  isFinanceAuditQuery,
  pickFinanceTerms,
  scoreFinanceDataset,
  extractSearchQuery,
} from './ai/intents.mjs';
export {
  parseApiKeys,
  createKeyPool,
  pickPoolKeys,
  markKeyCooldown,
  getGeminiKeys,
  getGroqKeys,
  getLlmProviderSummary,
} from './ai/llm_pool.mjs';

export async function askGovDataAssistant({ message, province = 'all', history = [] } = {}, deps = {}) {
  const cleanMessage = String(message || '').trim();
  const scope = resolveProvinceScope(cleanMessage, province);
  const intents = detectIntents(cleanMessage);
  const followUps = buildFollowUps(scope, intents);

  // Attempt multi-hop agentic tool-calling first when LLM keys are configured
  if (!scope.unlaunchedProvince && process.env.DISABLE_AGENTIC_AI !== '1') {
    const agentOut = await runAgenticLoop({
      message: cleanMessage,
      history,
      scope,
      deps,
    }).catch(() => null);

    if (agentOut?.answer) {
      return {
        answer: agentOut.answer,
        province_used: scope.effectiveProvince,
        province_label: scope.provinceLabel,
        intents,
        mode: agentOut.mode,
        citations: agentOut.citations || [],
        tool_trace: agentOut.tool_trace || [],
        follow_ups: followUps,
        generated_at: new Date().toISOString(),
      };
    }
  }

  const ctx = scope.unlaunchedProvince
    ? createEmptyContext()
    : await retrieveContext(cleanMessage, scope, intents);

  const citations = scope.unlaunchedProvince ? [] : buildCitations(scope, intents, ctx);

  let { answer, mode } = await synthesizeWithLlmProviders(cleanMessage, history, scope, intents, ctx);

  if (!answer) {
    answer = synthesizeGroundedThai(cleanMessage, scope, intents, ctx);
    mode = 'grounded_rag';
  }

  return {
    answer,
    province_used: scope.effectiveProvince,
    province_label: scope.provinceLabel,
    intents,
    mode,
    citations,
    tool_trace: [],
    follow_ups: followUps,
    generated_at: new Date().toISOString(),
  };
}

function splitTextForStreaming(text, targetChars = 36) {
  const src = String(text || '');
  if (!src) return [];
  const lines = src.split(/(\n+)/);
  const chunks = [];
  for (const seg of lines) {
    if (!seg) continue;
    if (/^\n+$/.test(seg) || seg.length <= targetChars) {
      chunks.push(seg);
      continue;
    }
    let idx = 0;
    while (idx < seg.length) {
      let end = Math.min(idx + targetChars, seg.length);
      if (end < seg.length) {
        const space = seg.lastIndexOf(' ', end);
        if (space > idx + 12) end = space + 1;
      }
      chunks.push(seg.slice(idx, end));
      idx = end;
    }
  }
  return chunks;
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function askGovDataAssistantStream({
  message,
  province = 'all',
  history = [],
  onEvent = () => {},
  signal,
  chunkDelayMs = 12,
} = {}) {
  const cleanMessage = String(message || '').trim();
  const scope = resolveProvinceScope(cleanMessage, province);
  const intents = detectIntents(cleanMessage);

  onEvent('status', {
    stage: 'retrieving',
    province_used: scope.effectiveProvince,
    province_label: scope.provinceLabel,
    intents,
  });

  if (!scope.unlaunchedProvince && process.env.DISABLE_AGENTIC_AI !== '1' && !signal?.aborted) {
    const agentOut = await runAgenticLoop({
      message: cleanMessage,
      history,
      scope,
    }).catch(() => null);

    if (agentOut?.answer && !signal?.aborted) {
      const followUps = buildFollowUps(scope, intents);
      onEvent('meta', {
        province_used: scope.effectiveProvince,
        province_label: scope.provinceLabel,
        intents,
        citations: agentOut.citations || [],
        tool_trace: agentOut.tool_trace || [],
        follow_ups: followUps,
      });
      onEvent('status', { stage: 'generating' });
      const chunks = splitTextForStreaming(agentOut.answer, 40);
      for (const chunk of chunks) {
        if (signal?.aborted) break;
        onEvent('delta', { text: chunk });
        if (chunkDelayMs > 0) await delay(chunkDelayMs);
      }
      const finalAgentResult = {
        answer: agentOut.answer,
        province_used: scope.effectiveProvince,
        province_label: scope.provinceLabel,
        intents,
        mode: agentOut.mode,
        citations: agentOut.citations || [],
        tool_trace: agentOut.tool_trace || [],
        follow_ups: followUps,
        generated_at: new Date().toISOString(),
      };
      if (!signal?.aborted) onEvent('done', finalAgentResult);
      return finalAgentResult;
    }
  }

  const ctx = scope.unlaunchedProvince
    ? createEmptyContext()
    : await retrieveContext(cleanMessage, scope, intents);

  const citations = scope.unlaunchedProvince ? [] : buildCitations(scope, intents, ctx);
  const followUps = buildFollowUps(scope, intents);

  if (!signal?.aborted) {
    onEvent('meta', {
      province_used: scope.effectiveProvince,
      province_label: scope.provinceLabel,
      intents,
      citations,
      follow_ups: followUps,
    });
    onEvent('status', { stage: 'generating' });
  }

  let { answer, mode } = await synthesizeWithLlmProvidersStream(
    cleanMessage,
    history,
    scope,
    intents,
    ctx,
    {
      signal,
      onDelta: (text) => {
        if (!signal?.aborted && text) {
          onEvent('delta', { text });
        }
      },
    }
  );

  if (!answer && !signal?.aborted) {
    answer = synthesizeGroundedThai(cleanMessage, scope, intents, ctx);
    mode = 'grounded_rag';
    const chunks = splitTextForStreaming(answer, 40);
    for (const chunk of chunks) {
      if (signal?.aborted) break;
      onEvent('delta', { text: chunk });
      if (chunkDelayMs > 0) await delay(chunkDelayMs);
    }
  }

  const finalResult = {
    answer,
    province_used: scope.effectiveProvince,
    province_label: scope.provinceLabel,
    intents,
    mode,
    citations,
    follow_ups: followUps,
    generated_at: new Date().toISOString(),
  };

  if (!signal?.aborted) {
    onEvent('done', finalResult);
  }
  return finalResult;
}
