import crypto from 'node:crypto';
import { generateEmbedding, formatEmbeddingForDb } from '../lib/embeddings.mjs';

const POLITIGRAPH_GQL = 'https://politigraph.wevis.info/graphql';
const POLITIGRAPH_DOCS = 'https://politigraph.wevis.info/';

async function queryPolitigraph(query, timeoutMs = 20000) {
  const res = await fetch(POLITIGRAPH_GQL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'ThaiGovDataHub/3.2 (open-data-sync)',
    },
    body: JSON.stringify({ query }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`Politigraph GraphQL HTTP ${res.status}`);
  }
  const payload = await res.json();
  if (Array.isArray(payload?.errors) && payload.errors.length > 0 && !payload?.data) {
    throw new Error(`Politigraph GraphQL error: ${payload.errors[0]?.message || 'unknown'}`);
  }
  return payload.data || {};
}

const ORG_TYPE_TH = {
  PARLIAMENT: 'รัฐสภา',
  HOUSE_OF_REPRESENTATIVE: 'สภาผู้แทนราษฎร',
  HOUSE_OF_SENATE: 'วุฒิสภา',
  CABINET: 'คณะรัฐมนตรี',
  POLITICAL_PARTY: 'พรรคการเมือง',
  COMMITTEE: 'คณะกรรมาธิการ',
  SUBCOMMITTEE: 'คณะอนุกรรมาธิการ',
};

const BILL_STATUS_TH = {
  IN_PROGRESS: 'กำลังพิจารณา',
  ENACTED: 'บังคับใช้แล้ว',
  REJECTED: 'ไม่ผ่าน/ตกไป',
  MERGED: 'รวมร่าง',
  WITHDRAWN: 'ถอนร่าง',
};

/**
 * Fetches Thai Parliament bills, vote events, and political organizations
 * from WeVis Politigraph open GraphQL API.
 */
export async function fetchPolitigraphBundle() {
  const nowIso = new Date().toISOString();
  const datasets = [];
  const resources = [];
  const tabularRecords = [];

  try {
    const [overviewData, billsData, votesData] = await Promise.all([
      queryPolitigraph(`{
        billsConnection { totalCount }
        voteEventsConnection { totalCount }
        peopleConnection { totalCount }
        organizationsConnection { totalCount }
        motionsConnection { totalCount }
        organizations(limit: 200) {
          id name name_en abbreviation classification term founding_date dissolution_date
        }
      }`),
      queryPolitigraph(`{
        bills(limit: 300, sort: [{ proposal_date: DESC }]) {
          id title nickname status proposal_date creator_type categories
          creators { ... on Person { name } ... on Organization { name } }
        }
      }`),
      queryPolitigraph(`{
        voteEvents(limit: 300, sort: [{ start_date: DESC }]) {
          id title nickname start_date result agree_count disagree_count abstain_count novote_count
          organizations { name }
        }
      }`),
    ]);

    const totalBills = overviewData.billsConnection?.totalCount || 0;
    const totalVotes = overviewData.voteEventsConnection?.totalCount || 0;
    const totalPeople = overviewData.peopleConnection?.totalCount || 0;
    const totalOrgs = overviewData.organizationsConnection?.totalCount || 0;
    const totalMotions = overviewData.motionsConnection?.totalCount || 0;

    const bills = Array.isArray(billsData.bills) ? billsData.bills : [];
    const voteEvents = Array.isArray(votesData.voteEvents) ? votesData.voteEvents : [];
    const orgs = Array.isArray(overviewData.organizations) ? overviewData.organizations : [];

    // 1. Bills (latest 300)
    const billCols = ['วันที่เสนอ', 'ชื่อร่างกฎหมาย', 'ชื่อเรียก', 'สถานะ', 'ผู้เสนอ', 'ประเภทผู้เสนอ', 'หมวดหมู่'];
    const billRows = bills.map((b) => {
      const creators = Array.isArray(b.creators)
        ? b.creators.map((c) => c?.name).filter(Boolean).join(', ')
        : '';
      const cats = Array.isArray(b.categories) ? b.categories.filter(Boolean).join(', ') : '';
      return {
        วันที่เสนอ: String(b.proposal_date || ''),
        ชื่อร่างกฎหมาย: String(b.title || '').replace(/\s+/g, ' ').slice(0, 320),
        ชื่อเรียก: String(b.nickname || '—'),
        สถานะ: BILL_STATUS_TH[b.status] || String(b.status || '—'),
        ผู้เสนอ: creators || '—',
        ประเภทผู้เสนอ: String(b.creator_type || '—'),
        หมวดหมู่: cats || '—',
      };
    });

    const billDsId = 'bangkok:politigraph:bills';
    const billHash = crypto
      .createHash('sha256')
      .update(`${billDsId}:${totalBills}:${billRows[0]?.วันที่เสนอ || ''}:${billRows[0]?.ชื่อร่างกฎหมาย || ''}`)
      .digest('hex');
    const billSearch = [
      'ร่างกฎหมาย รัฐสภาไทย พ.ร.บ. WeVis Politigraph สถานะร่างกฎหมาย ผู้เสนอ พรรคการเมือง ประชาชน',
      ...billRows.slice(0, 25).map((r) => `${r.ชื่อร่างกฎหมาย} ${r.ชื่อเรียก} ${r.สถานะ}`),
    ].join(' ').slice(0, 4000);
    const billEmb = await generateEmbedding(billSearch);

    datasets.push({
      id: billDsId,
      external_id: 'politigraph_bills',
      province_slug: 'bangkok',
      source_id: 'bangkok_wevis_politigraph',
      title: `ร่างกฎหมายที่เสนอเข้าสู่รัฐสภาไทย (ทั้งหมด ${totalBills.toLocaleString()} ร่าง · Politigraph)`,
      description:
        `ข้อมูลร่างพระราชบัญญัติและร่างกฎหมายที่เสนอต่อรัฐสภาไทยล่าสุด ${billRows.length} ร่าง (จากทั้งหมด ${totalBills.toLocaleString()} ร่าง) พร้อมสถานะการพิจารณาและผู้เสนอ จาก WeVis Politigraph GraphQL Open API`,
      organization: 'WeVis Politigraph Open API',
      category: 'law',
      tags: ['รัฐสภา', 'ร่างกฎหมาย', 'พ.ร.บ.', 'ส.ส.', 'นิติบัญญัติ', 'Politigraph', 'GraphQL'],
      formats: ['JSON', 'GRAPHQL', 'TABLE'],
      license: 'WeVis Politigraph Open API',
      update_frequency: 'daily',
      source_url: POLITIGRAPH_DOCS,
      source_created_at: nowIso,
      source_modified_at: billRows[0]?.วันที่เสนอ ? `${billRows[0].วันที่เสนอ}T00:00:00Z` : nowIso,
      content_hash: billHash,
      search_text: billSearch,
      embedding: formatEmbeddingForDb(billEmb),
      raw_metadata: { total_bills: totalBills, total_motions: totalMotions, total_people: totalPeople },
      fetched_at: nowIso,
      updated_at: nowIso,
    });
    const billResId = `${billDsId}:res:table`;
    resources.push({
      id: billResId,
      dataset_id: billDsId,
      name: `ตารางร่างกฎหมายล่าสุด ${billRows.length} รายการ (GraphQL)`,
      format: 'TABLE',
      url: POLITIGRAPH_GQL,
      size_bytes: null,
      mimetype: 'application/json',
      last_modified: nowIso,
      row_count: totalBills,
      columns: billCols,
      extracted_text: billRows
        .slice(0, 6)
        .map((r) => `[${r.วันที่เสนอ}] ${r.ชื่อร่างกฎหมาย.slice(0, 110)} (${r.สถานะ})`)
        .join('\n')
        .slice(0, 2000),
      content_hash: billHash,
      hydrated_at: nowIso,
    });
    for (let i = 0; i < billRows.length; i++) {
      const rec = billRows[i];
      tabularRecords.push({
        dataset_id: billDsId,
        resource_id: billResId,
        province_slug: 'bangkok',
        row_index: i + 1,
        record_data: rec,
        row_text: `${rec.วันที่เสนอ} ${rec.ชื่อร่างกฎหมาย} ${rec.ชื่อเรียก} ${rec.สถานะ} ${rec.ผู้เสนอ} ${rec.หมวดหมู่}`.slice(0, 1500),
      });
    }

    // 2. Vote Events (latest 300)
    const voteCols = ['วันที่ลงมติ', 'ญัตติ/ร่างกฎหมาย', 'ผลการลงมติ', 'เห็นด้วย', 'ไม่เห็นด้วย', 'งดออกเสียง', 'ไม่ลงคะแนน', 'สภา/องค์กร'];
    const voteRows = voteEvents.map((v) => ({
      วันที่ลงมติ: String(v.start_date || ''),
      'ญัตติ/ร่างกฎหมาย': String(v.title || v.nickname || '').replace(/\s+/g, ' ').slice(0, 320),
      ผลการลงมติ: String(v.result || '—'),
      เห็นด้วย: v.agree_count ?? null,
      ไม่เห็นด้วย: v.disagree_count ?? null,
      งดออกเสียง: v.abstain_count ?? null,
      ไม่ลงคะแนน: v.novote_count ?? null,
      'สภา/องค์กร': Array.isArray(v.organizations) ? v.organizations.map((o) => o?.name).filter(Boolean).join(', ') || '—' : '—',
    }));

    const voteDsId = 'bangkok:politigraph:vote_events';
    const voteHash = crypto
      .createHash('sha256')
      .update(`${voteDsId}:${totalVotes}:${voteRows[0]?.วันที่ลงมติ || ''}:${voteRows[0]?.['ญัตติ/ร่างกฎหมาย'] || ''}`)
      .digest('hex');
    const voteSearch = [
      'ผลการลงมติ รัฐสภา โหวตสภา ส.ส. ส.ว. เห็นด้วย ไม่เห็นด้วย งดออกเสียง Politigraph',
      ...voteRows.slice(0, 25).map((r) => `${r['ญัตติ/ร่างกฎหมาย']} ${r.ผลการลงมติ}`),
    ].join(' ').slice(0, 4000);
    const voteEmb = await generateEmbedding(voteSearch);

    datasets.push({
      id: voteDsId,
      external_id: 'politigraph_vote_events',
      province_slug: 'bangkok',
      source_id: 'bangkok_wevis_politigraph',
      title: `บันทึกผลการลงมติในรัฐสภาไทย (ทั้งหมด ${totalVotes.toLocaleString()} มติ · Politigraph)`,
      description:
        `ผลการลงมติและคะแนนโหวตล่าสุด ${voteRows.length} มติ (จากทั้งหมด ${totalVotes.toLocaleString()} มติ) ในสภาผู้แทนราษฎรและรัฐสภาไทย แยกเห็นด้วย/ไม่เห็นด้วย/งดออกเสียง/ไม่ลงคะแนน`,
      organization: 'WeVis Politigraph Open API',
      category: 'law',
      tags: ['ผลโหวต', 'ลงมติ', 'รัฐสภา', 'ส.ส.', 'ญัตติ', 'Politigraph'],
      formats: ['JSON', 'GRAPHQL', 'TABLE'],
      license: 'WeVis Politigraph Open API',
      update_frequency: 'daily',
      source_url: POLITIGRAPH_DOCS,
      source_created_at: nowIso,
      source_modified_at: voteRows[0]?.วันที่ลงมติ ? `${voteRows[0].วันที่ลงมติ}T00:00:00Z` : nowIso,
      content_hash: voteHash,
      search_text: voteSearch,
      embedding: formatEmbeddingForDb(voteEmb),
      raw_metadata: { total_votes: totalVotes, total_bills: totalBills },
      fetched_at: nowIso,
      updated_at: nowIso,
    });
    const voteResId = `${voteDsId}:res:table`;
    resources.push({
      id: voteResId,
      dataset_id: voteDsId,
      name: `ตารางผลการลงมติรัฐสภาล่าสุด ${voteRows.length} มติ`,
      format: 'TABLE',
      url: POLITIGRAPH_GQL,
      size_bytes: null,
      mimetype: 'application/json',
      last_modified: nowIso,
      row_count: totalVotes,
      columns: voteCols,
      extracted_text: voteRows
        .slice(0, 6)
        .map((r) => `[${r.วันที่ลงมติ}] ${r['ญัตติ/ร่างกฎหมาย'].slice(0, 90)} → ${r.ผลการลงมติ} (${r.เห็นด้วย ?? 0}/${r.ไม่เห็นด้วย ?? 0})`)
        .join('\n')
        .slice(0, 2000),
      content_hash: voteHash,
      hydrated_at: nowIso,
    });
    for (let i = 0; i < voteRows.length; i++) {
      const rec = voteRows[i];
      tabularRecords.push({
        dataset_id: voteDsId,
        resource_id: voteResId,
        province_slug: 'bangkok',
        row_index: i + 1,
        record_data: rec,
        row_text: `${rec.วันที่ลงมติ} ${rec['ญัตติ/ร่างกฎหมาย']} ${rec.ผลการลงมติ} เห็นด้วย ${rec.เห็นด้วย ?? 0} ไม่เห็นด้วย ${rec.ไม่เห็นด้วย ?? 0} ${rec['สภา/องค์กร']}`.slice(0, 1500),
      });
    }

    // 3. Organizations (all ~120)
    const orgCols = ['ชื่อองค์กร/พรรค', 'ชื่อภาษาอังกฤษ', 'อักษรย่อ', 'ประเภท', 'สมัย/ชุด', 'วันก่อตั้ง', 'วันยุบ'];
    const orgRows = orgs.map((o) => ({
      'ชื่อองค์กร/พรรค': String(o.name || ''),
      ชื่อภาษาอังกฤษ: String(o.name_en || '—'),
      อักษรย่อ: String(o.abbreviation || '—'),
      ประเภท: ORG_TYPE_TH[o.classification] || String(o.classification || '—'),
      'สมัย/ชุด': o.term !== null && o.term !== undefined ? String(o.term) : '—',
      วันก่อตั้ง: String(o.founding_date || '—'),
      วันยุบ: String(o.dissolution_date || '—'),
    }));

    const orgDsId = 'bangkok:politigraph:organizations';
    const orgHash = crypto.createHash('sha256').update(`${orgDsId}:${totalOrgs}:${orgRows.length}`).digest('hex');
    const orgSearch = [
      'พรรคการเมือง สภาผู้แทนราษฎร วุฒิสภา คณะรัฐมนตรี รัฐสภาไทย องค์กรการเมือง Politigraph',
      ...orgRows.slice(0, 40).map((r) => `${r['ชื่อองค์กร/พรรค']} ${r.อักษรย่อ} ${r.ประเภท}`),
    ].join(' ').slice(0, 4000);
    const orgEmb = await generateEmbedding(orgSearch);

    datasets.push({
      id: orgDsId,
      external_id: 'politigraph_organizations',
      province_slug: 'bangkok',
      source_id: 'bangkok_wevis_politigraph',
      title: `พรรคการเมืองและองค์กรในรัฐสภาไทย (${orgRows.length} องค์กร · Politigraph)`,
      description:
        `รายชื่อพรรคการเมือง สภาผู้แทนราษฎร วุฒิสภา คณะรัฐมนตรี และคณะกรรมาธิการในฐานข้อมูล WeVis Politigraph พร้อมสมัย/ชุด วันก่อตั้ง และวันยุบองค์กร`,
      organization: 'WeVis Politigraph Open API',
      category: 'law',
      tags: ['พรรคการเมือง', 'รัฐสภา', 'ครม.', 'สภาผู้แทนราษฎร', 'วุฒิสภา', 'Politigraph'],
      formats: ['JSON', 'GRAPHQL', 'TABLE'],
      license: 'WeVis Politigraph Open API',
      update_frequency: 'weekly',
      source_url: POLITIGRAPH_DOCS,
      source_created_at: nowIso,
      source_modified_at: nowIso,
      content_hash: orgHash,
      search_text: orgSearch,
      embedding: formatEmbeddingForDb(orgEmb),
      raw_metadata: {
        total_organizations: totalOrgs,
        total_people: totalPeople,
        by_type: orgs.reduce((acc, o) => {
          const k = o.classification || 'OTHER';
          acc[k] = (acc[k] || 0) + 1;
          return acc;
        }, {}),
      },
      fetched_at: nowIso,
      updated_at: nowIso,
    });
    const orgResId = `${orgDsId}:res:table`;
    resources.push({
      id: orgResId,
      dataset_id: orgDsId,
      name: `ตารางพรรคการเมืองและองค์กรรัฐสภา (${orgRows.length} แห่ง)`,
      format: 'TABLE',
      url: POLITIGRAPH_GQL,
      size_bytes: null,
      mimetype: 'application/json',
      last_modified: nowIso,
      row_count: orgRows.length,
      columns: orgCols,
      extracted_text: orgRows
        .slice(0, 8)
        .map((r) => `${r['ชื่อองค์กร/พรรค']} (${r.ประเภท})`)
        .join('\n')
        .slice(0, 2000),
      content_hash: orgHash,
      hydrated_at: nowIso,
    });
    for (let i = 0; i < orgRows.length; i++) {
      const rec = orgRows[i];
      tabularRecords.push({
        dataset_id: orgDsId,
        resource_id: orgResId,
        province_slug: 'bangkok',
        row_index: i + 1,
        record_data: rec,
        row_text: `${rec['ชื่อองค์กร/พรรค']} ${rec.ชื่อภาษาอังกฤษ} ${rec.อักษรย่อ} ${rec.ประเภท}`.slice(0, 1500),
      });
    }

    return {
      datasets,
      resources,
      tabularRecords,
      newsItems: [],
      sourceResults: {
        bangkok_wevis_politigraph: { ok: true, count: datasets.length },
      },
      summary: { totalBills, totalVotes, totalPeople, totalOrgs, billsStored: billRows.length, votesStored: voteRows.length },
    };
  } catch (err) {
    return {
      datasets,
      resources,
      tabularRecords,
      newsItems: [],
      sourceResults: {
        bangkok_wevis_politigraph: { ok: false, count: 0, error: err.message },
      },
    };
  }
}
