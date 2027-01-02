import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { runAgenticLoop } from '../server/lib/ai/agent_loop.mjs';

describe('agent_loop multi-hop tool calling', () => {
  it('executes 2-hop Gemini tool calls and harvests citations + tool_trace', async () => {
    let callCount = 0;
    const mockFetch = async () => {
      callCount++;
      if (callCount === 1) {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        functionCall: {
                          name: 'aggregate_tabular_data',
                          args: { dataset_id: 'bangkok:egp:provinces_summary', group_by: 'ภาค', metric_field: 'มูลค่าสัญญารวม (ล้านบาท)', agg: 'sum' },
                        },
                      },
                    ],
                  },
                },
              ],
            };
          },
        };
      }
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            candidates: [
              {
                content: {
                  parts: [{ text: '### สรุปผล\n- ยอดรวมทั้งประเทศ **79,243.25 ล้านบาท**' }],
                },
              },
            ],
          };
        },
      };
    };

    const out = await runAgenticLoop({
      message: 'รวมมูลค่า e-GP แยกตามภาค',
      geminiKeys: ['mock-key-1'],
      groqKeys: [],
      fetchImpl: mockFetch,
      deps: {
        aggregateTabularData: async () => ({
          source: 'server_scan',
          total_rows_scanned: 77,
          overall: { sum: 79243.25 },
          groups: [{ key: 'ภาคกลาง', value: 40000 }],
        }),
      },
    });

    assert.equal(out.mode, 'gemini_agent');
    assert.equal(out.tool_trace.length, 1);
    assert.equal(out.tool_trace[0].tool, 'aggregate_tabular_data');
    assert.equal(out.citations.length, 1);
    assert.ok(out.answer.includes('79,243.25'));
  });

  it('falls back to Groq tool-calling when Gemini fails', async () => {
    let groqCalls = 0;
    const mockFetch = async (url) => {
      if (url.includes('generativelanguage.googleapis.com')) {
        return { ok: false, status: 429, async text() { return 'rate limited'; } };
      }
      groqCalls++;
      if (groqCalls === 1) {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              choices: [
                {
                  message: {
                    role: 'assistant',
                    tool_calls: [
                      {
                        id: 'tc_1',
                        type: 'function',
                        function: { name: 'compare_provinces', arguments: JSON.stringify({ provinces: ['nan'] }) },
                      },
                    ],
                  },
                },
              ],
            };
          },
        };
      }
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            choices: [{ message: { role: 'assistant', content: '### น่าน\n- งบต่อหัว **4,000 บาท**' } }],
          };
        },
      };
    };

    const out = await runAgenticLoop({
      message: 'เทียบงบต่อหัวน่าน',
      geminiKeys: ['bad-gem-key'],
      groqKeys: ['mock-groq-key'],
      fetchImpl: mockFetch,
      deps: {
        compareProvinces: async () => ({
          total_matched: 1,
          datasets_used: ['bangkok:dopa:population_provinces_77'],
          items: [{ province_slug: 'nan', budget_per_capita_thb: 4000 }],
        }),
      },
    });

    assert.equal(out.mode, 'groq_agent');
    assert.equal(out.tool_trace[0].tool, 'compare_provinces');
    assert.equal(out.citations[0].dataset_id, 'bangkok:dopa:population_provinces_77');
  });
});
