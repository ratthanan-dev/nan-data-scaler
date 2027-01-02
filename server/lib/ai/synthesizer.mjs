import { PROVINCES, getProvince, getActiveProvinces } from '../../connectors/provinces.mjs';
import { ACTIVE_SLUGS, formatProvinceShort } from './province_scope.mjs';
import { formatThaiTime, fmtNum, latestObserved, summarizeRecord } from './formatters.mjs';

// ============================================================
// Mode B: Deterministic Zero-Key Grounded Thai Synthesizer
// ============================================================

export function synthesizeGroundedThai(message, scope, intents, ctx) {
  const sections = [];
  const { effectiveProvince, provinceLabel, unlaunchedProvince } = scope;

  if (unlaunchedProvince) {
    const activeNames = getActiveProvinces().map((p) => p.name_th).join(', ');
    sections.push(
      `### ยังไม่เปิดข้อมูล${unlaunchedProvince.name_th}\n` +
        `- ขณะนี้จังหวัด**${unlaunchedProvince.name_th}**อยู่ในแผนขยาย **เฟสถัดไป** จึงยังไม่มีข้อมูลตรวจวัดและชุดข้อมูลสดในระบบ\n` +
        `- ปัจจุบันเปิดใช้งานแล้ว **${ACTIVE_SLUGS.size} จังหวัด**: ${activeNames}\n` +
        `- หากต้องการถามข้อมูลจังหวัดที่เปิดแล้ว สามารถระบุชื่อจังหวัดหรือเลือกจากปุ่มด้านบนได้ทันที`
    );
    return sections.join('\n\n');
  }

  if (intents.includes('stats_overview')) {
    const s = ctx.stats;
    if (s) {
      const updated = formatThaiTime(s.last_synced_at);
      sections.push(
        `### ภาพรวมข้อมูล · ${provinceLabel}\n` +
          `- ชุดข้อมูลเปิดทั้งหมด: **${fmtNum(s.datasets_count)}** ชุด (${fmtNum(s.resources_count)} ไฟล์)\n` +
          `- แถวข้อมูลตารางพร้อมค้น: **${fmtNum(s.tabular_records_count)}** แถว\n` +
          `- จุดตรวจวัดสิ่งแวดล้อม/ดาวเทียม: **${fmtNum(s.env_readings_count)}** รายการ\n` +
          `- ข่าวประกาศราชการ: **${fmtNum(s.news_count)}** รายการ${updated ? ` · อัปเดตล่าสุด ${updated}` : ''}`
      );
    }
  }

  if (intents.includes('hotspot')) {
    const hs = ctx.env.hotspots;
    if (hs.length > 0) {
      const ts = formatThaiTime(latestObserved(hs));
      const lines = [
        `### จุดความร้อนไฟป่า 24 ชม. · ${provinceLabel}`,
        effectiveProvince === 'all'
          ? `- รวมจุดความร้อนทั้ง ${hs.length} จังหวัด: **${fmtNum(ctx.env.totalHotspots)} จุด/24ชม.** (NASA FIRMS NOAA-20 VIIRS${ts ? ` · ข้อมูล ณ ${ts}` : ''})`
          : `- พบจุดความร้อน **${fmtNum(hs[0].primary_value)} จุด/24ชม.** สถานะ **${hs[0].status_label}** (ความแรงสูงสุด ${fmtNum(hs[0].metrics?.max_frp_mw, 1)} MW${ts ? ` · ณ ${ts}` : ''})`,
      ];
      if (effectiveProvince === 'all') {
        for (const r of hs.slice(0, 5)) {
          lines.push(
            `- ${formatProvinceShort(r.province_slug)}: **${fmtNum(r.primary_value)} จุด** (${r.status_label}${r.metrics?.max_frp_mw ? ` · FRP สูงสุด ${fmtNum(r.metrics.max_frp_mw, 1)} MW` : ''})`
          );
        }
      }
      sections.push(lines.join('\n'));
    } else {
      sections.push(`### จุดความร้อนไฟป่า 24 ชม. · ${provinceLabel}\n- ยังไม่มีรายงานจุดความร้อนล่าสุดในฐานข้อมูลสำหรับพื้นที่นี้`);
    }
  }

  if (intents.includes('air_quality')) {
    const airList = effectiveProvince === 'all' ? ctx.env.airTopDistinct : ctx.env.air.slice(0, 6);
    if (airList.length > 0) {
      const ts = formatThaiTime(latestObserved(ctx.env.air));
      const lines = [
        `### ฝุ่น PM2.5 ล่าสุด · ${provinceLabel}${ts ? ` (ณ ${ts})` : ''}`,
      ];
      if (effectiveProvince === 'all') {
        lines.push(`- แสดงสถานีค่าสูงสุดแยกตามจังหวัด จากทั้งหมด **${ctx.env.air.length}** สถานีที่เก็บไว้`);
      }
      for (const r of airList.slice(0, 5)) {
        const place = effectiveProvince === 'all' ? `${formatProvinceShort(r.province_slug)} · ${r.station_name}` : `${r.station_name}${r.district ? ` (${r.district})` : ''}`;
        const aqiStr = r.metrics?.aqi !== null && r.metrics?.aqi !== undefined ? ` · AQI ${fmtNum(r.metrics.aqi)}` : '';
        lines.push(`- ${place}: **${fmtNum(r.primary_value, 1)} µg/m³** (${r.status_label}${aqiStr})`);
      }
      sections.push(lines.join('\n'));
    } else {
      sections.push(`### ฝุ่น PM2.5 ล่าสุด · ${provinceLabel}\n- ยังไม่มีค่าตรวจวัดคุณภาพอากาศล่าสุดในฐานข้อมูลสำหรับพื้นที่นี้`);
    }
  }

  if (intents.includes('dam_storage')) {
    const dams = ctx.env.dams;
    if (dams.length > 0) {
      const ts = formatThaiTime(latestObserved(dams));
      const lines = [`### ปริมาณน้ำเขื่อนหลัก · ${provinceLabel}${ts ? ` (ข้อมูล ${ts})` : ''}`];
      for (const d of dams.slice(0, 6)) {
        const mcm = d.metrics?.dam_storage_mcm !== null && d.metrics?.dam_storage_mcm !== undefined
          ? ` · ${fmtNum(d.metrics.dam_storage_mcm, 1)} ล้าน ลบ.ม.`
          : '';
        const basin = d.metrics?.basin ? ` · ${d.metrics.basin}` : '';
        const provPrefix = effectiveProvince === 'all' ? `${formatProvinceShort(d.province_slug)} ` : '';
        lines.push(`- ${provPrefix}**${d.station_name}**: **${fmtNum(d.primary_value, 2)}% ความจุ** (${d.status_label}${mcm}${basin})`);
      }
      sections.push(lines.join('\n'));
    } else {
      sections.push(`### ปริมาณน้ำเขื่อนหลัก · ${provinceLabel}\n- ไม่พบข้อมูลเขื่อนขนาดใหญ่ในพื้นที่นี้ หากต้องการดูภาพรวมเขื่อนหลัก ลองถาม “เขื่อนไหนน้ำเยอะสุดตอนนี้”`);
    }
  }

  if (intents.includes('water_level')) {
    const water = ctx.env.water;
    if (water.length > 0) {
      const ts = formatThaiTime(latestObserved(water));
      const lines = [`### ระดับน้ำท่า · ${provinceLabel}${ts ? ` (ณ ${ts})` : ''}`];
      for (const w of water.slice(0, 6)) {
        const prov = effectiveProvince === 'all' ? `${formatProvinceShort(w.province_slug)} · ` : '';
        const river = w.metrics?.river ? ` (${w.metrics.river})` : '';
        const diff =
          w.metrics?.diff_wl_bank !== null && w.metrics?.diff_wl_bank !== undefined && w.metrics?.diff_wl_bank_text
            ? ` · ${w.metrics.diff_wl_bank_text} ${fmtNum(w.metrics.diff_wl_bank, 2)}`
            : '';
        lines.push(`- ${prov}**${w.station_name}**${river}: **${fmtNum(w.primary_value, 2)} ${w.primary_unit}** (${w.status_label}${diff})`);
      }
      sections.push(lines.join('\n'));
    } else {
      sections.push(`### ระดับน้ำท่า · ${provinceLabel}\n- ยังไม่มีข้อมูลสถานีวัดระดับน้ำท่าล่าสุดในพื้นที่นี้`);
    }
  }

  if (intents.includes('rainfall')) {
    const rain = ctx.env.rain;
    if (rain.length > 0) {
      const ts = formatThaiTime(latestObserved(rain));
      const maxRain = rain[0];
      const lines = [
        `### ปริมาณฝนสะสม 24 ชม. · ${provinceLabel}${ts ? ` (ณ ${ts})` : ''}`,
        `- สูงสุดอยู่ที่ ${effectiveProvince === 'all' ? `${formatProvinceShort(maxRain.province_slug)} ` : ''}**${maxRain.station_name}**: **${fmtNum(maxRain.primary_value, 1)} มม.** (${maxRain.status_label})`,
      ];
      for (const r of rain.slice(1, 5)) {
        lines.push(`- ${effectiveProvince === 'all' ? `${formatProvinceShort(r.province_slug)} · ` : ''}${r.station_name}: **${fmtNum(r.primary_value, 1)} มม.** (${r.status_label})`);
      }
      sections.push(lines.join('\n'));
    } else {
      sections.push(`### ปริมาณฝนสะสม 24 ชม. · ${provinceLabel}\n- ยังไม่มีข้อมูลปริมาณฝนล่าสุดในพื้นที่นี้`);
    }
  }

  if (intents.includes('weather')) {
    const wx = ctx.env.weather;
    if (wx.length > 0) {
      const ts = formatThaiTime(latestObserved(wx));
      const lines = [`### สภาพอากาศสถานีกรมอุตุนิยมวิทยา · ${provinceLabel}${ts ? ` (ณ ${ts})` : ''}`];
      for (const w of wx.slice(0, 6)) {
        const prov = effectiveProvince === 'all' ? `${formatProvinceShort(w.province_slug)} · ` : '';
        const range =
          w.metrics?.min_temp_c !== undefined && w.metrics?.max_temp_c !== undefined
            ? ` · ต่ำสุด–สูงสุด ${fmtNum(w.metrics.min_temp_c, 1)}–${fmtNum(w.metrics.max_temp_c, 1)} °C`
            : '';
        const hum =
          w.metrics?.relative_humidity_pct !== null && w.metrics?.relative_humidity_pct !== undefined
            ? ` · ความชื้น ${fmtNum(w.metrics.relative_humidity_pct)}%`
            : '';
        lines.push(`- ${prov}**${w.station_name}**: **${fmtNum(w.primary_value, 1)} °C** (${w.status_label}${range}${hum})`);
      }
      sections.push(lines.join('\n'));
    } else {
      sections.push(`### สภาพอากาศ · ${provinceLabel}\n- ยังไม่มีข้อมูลสภาพอากาศล่าสุดในฐานข้อมูลสำหรับพื้นที่นี้`);
    }
  }

  if (intents.includes('earthquake')) {
    const eqEnv = ctx.env.earthquakes || [];
    const eqTable =
      effectiveProvince !== 'all' && ctx.earthquakes?.provinceRows?.length > 0
        ? ctx.earthquakes.provinceRows
        : ctx.earthquakes?.rows || [];
    if (eqTable.length > 0) {
      const lines = [`### รายงานแผ่นดินไหวล่าสุด (TMD) · ${provinceLabel}`];
      for (const r of eqTable.slice(0, 6)) {
        const d = r.record_data || {};
        lines.push(
          `- **M${d['ขนาด (M)'] ?? '—'}** (${d['ระดับ'] || '—'}) ลึก ${d['ความลึก (กม.)'] ?? '—'} กม. · ${d['จุดศูนย์กลาง'] || ''} (${d['วันเวลาไทย'] || ''})`
        );
      }
      if (effectiveProvince !== 'all' && (ctx.earthquakes?.provinceRows?.length || 0) === 0) {
        lines.push(`- *ไม่พบศูนย์กลางแผ่นดินไหวล่าสุดในเขต${provinceLabel} รายการด้านบนเป็นเหตุการณ์ล่าสุดในประเทศไทยและภูมิภาคใกล้เคียง*`);
      }
      sections.push(lines.join('\n'));
    } else if (eqEnv.length > 0) {
      const lines = [`### รายงานแผ่นดินไหวล่าสุด (TMD) · ${provinceLabel}`];
      for (const r of eqEnv.slice(0, 5)) {
        lines.push(
          `- **M${r.primary_value ?? '—'}** (${r.status_label}) ลึก ${r.metrics?.depth_km ?? '—'} กม. · ${r.station_name} (${formatThaiTime(r.observed_at)})`
        );
      }
      sections.push(lines.join('\n'));
    } else {
      sections.push(`### รายงานแผ่นดินไหวล่าสุด (TMD) · ${provinceLabel}\n- ยังไม่พบรายงานแผ่นดินไหวล่าสุดในฐานข้อมูลสำหรับพื้นที่นี้`);
    }
  }

  if (intents.includes('traffy')) {
    const tr = ctx.traffy;
    const lines = [];
    if (tr.provinceStat) {
      const s = tr.provinceStat;
      lines.push(
        `### สถิติ Traffy Fondue · ${provinceLabel}`,
        `- อันดับ **#${s['อันดับ']}** ทั่วประเทศ · เรื่องแจ้งสะสม **${fmtNum(s['เรื่องแจ้งสะสม'])} เรื่อง**`,
        `- หน่วยงานที่ใช้งาน **${fmtNum(s['หน่วยงานที่ใช้งาน'])} หน่วยงาน** · อัตราแก้ไขสำเร็จ **${s['อัตราแก้ไขสำเร็จ (%)']}%**` +
          (s['เวลารับเรื่องมัธยฐาน (ชม.)'] !== null && s['เวลารับเรื่องมัธยฐาน (ชม.)'] !== undefined
            ? ` · เวลารับเรื่องมัธยฐาน ${s['เวลารับเรื่องมัธยฐาน (ชม.)']} ชม.`
            : '')
      );
    } else if (tr.topProvinces?.length > 0 && effectiveProvince === 'all') {
      lines.push(`### สถิติ Traffy Fondue ครบ 77 จังหวัด (อันดับเรื่องแจ้งสูงสุด)`);
      for (const s of tr.topProvinces.slice(0, 5)) {
        lines.push(
          `- #${s['อันดับ']} **${s['จังหวัด']}**: **${fmtNum(s['เรื่องแจ้งสะสม'])} เรื่อง** · แก้ไขสำเร็จ **${s['อัตราแก้ไขสำเร็จ (%)']}%** (${fmtNum(s['หน่วยงานที่ใช้งาน'])} หน่วยงาน)`
        );
      }
    }

    if (tr.rows.length > 0) {
      const topCats = Object.entries(tr.byCategory)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
        .map(([k, v]) => `${k} (${v})`)
        .join(', ');
      const topStatus = Object.entries(tr.byStatus)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
        .map(([k, v]) => `${k} (${v})`)
        .join(', ');
      if (lines.length > 0) lines.push('');
      lines.push(
        `### ${tr.liveLabel || 'รายงานแจ้งปัญหาเมือง (Traffy Fondue ล่าสุด)'}`,
        `- ดึงตัวอย่างล่าสุด **${tr.rows.length}** เรื่อง${tr.filteredBy ? ` (กรองคำว่า “${tr.filteredBy}”)` : ''} จากทั้งหมด **${fmtNum(tr.total)}** เรื่องที่ซิงก์ไว้`,
        `- ประเภทที่พบบ่อย: ${topCats}`,
        `- สถานะเรื่อง: ${topStatus}`
      );
      for (const row of tr.rows.slice(0, 5)) {
        const d = row.record_data || {};
        const addr = String(d['ที่อยู่'] || '').replace(/\s+/g, ' ').trim();
        const desc = String(d['รายละเอียด'] || '').replace(/\s+/g, ' ').trim().slice(0, 80);
        lines.push(`- **${d.ticket_id || 'เรื่อง'}** [${d['สถานะ'] || '—'}] ${addr}${desc ? ` — ${desc}` : ''}`);
      }
    }

    if (lines.length > 0) {
      sections.push(lines.join('\n'));
    } else {
      sections.push(`### รายงานแจ้งปัญหาเมือง (Traffy Fondue)\n- ยังไม่พบรายการแจ้งปัญหาในฐานข้อมูลขณะนี้`);
    }
  }

  if (intents.includes('districts')) {
    if (ctx.districts.rows.length > 0) {
      const names = ctx.districts.rows
        .map((r) => {
          const d = r.record_data || {};
          return d['ชื่อเขต'] || d['district_name_th'] || d['ชื่ออำเภอ'] || d['amphoe_th'] || d['name_th'] || Object.values(d)[1] || '';
        })
        .filter(Boolean);
      const totalSubs = ctx.districts.rows.reduce((sum, r) => sum + (Number(r.record_data?.['จำนวนตำบล']) || 0), 0);
      const pObj = getProvince(scope.effectiveProvince);
      const unit = scope.effectiveProvince === 'bangkok' ? 'เขต' : 'อำเภอ';
      const subSuffix = totalSubs > 0 ? ` · รวม ${fmtNum(totalSubs)} ตำบล` : '';
      sections.push(
        `### รายชื่อ ${ctx.districts.total} ${unit} ${scope.effectiveProvince === 'bangkok' ? 'กรุงเทพมหานคร' : pObj ? `จังหวัด${pObj.name_th}` : provinceLabel}${subSuffix}\n` +
          (names.length > 0 ? `- ${names.slice(0, 50).join(', ')}` : `- พบข้อมูลตาราง ${ctx.districts.total} แถว สามารถกดปุ่มชุดข้อมูลด้านล่างเพื่อดูตารางเต็ม`)
      );
    } else if (scope.effectiveProvince !== 'all') {
      const p = getProvince(scope.effectiveProvince);
      sections.push(
        `### ข้อมูลอำเภอ · ${provinceLabel}\n` +
          `- ${provinceLabel} มีจำนวน **${p?.district_count ?? '—'} อำเภอ** ตามข้อมูลทะเบียนกรมการปกครอง (DOPA)`
      );
    } else {
      const totalAll = PROVINCES.reduce((sum, p) => sum + (Number(p.district_count) || 0), 0);
      const top5 = [...PROVINCES]
        .sort((a, b) => (b.district_count || 0) - (a.district_count || 0))
        .slice(0, 5)
        .map((p) => `${p.slug === 'bangkok' ? 'กทม.' : p.name_th} (${p.district_count})`)
        .join(', ');
      sections.push(
        `### ข้อมูลอำเภอ/เขตทั่วประเทศ (DOPA)\n` +
          `- ระบบรองรับตารางรายชื่อครบ **${fmtNum(totalAll)} อำเภอ/เขต ใน 77 จังหวัดทั่วไทย**\n` +
          `- จังหวัดที่มีจำนวนมากที่สุด 5 อันดับแรก: ${top5}\n` +
          `- ลองถาม เช่น “จังหวัดเชียงใหม่มีกี่อำเภอ” หรือ “รายชื่อ 50 เขต กทม.” เพื่อดูรายชื่อเต็ม`
      );
    }
  }

  if (intents.includes('news') || (intents.includes('stats_overview') && ctx.news.length > 0)) {
    if (ctx.news.length > 0) {
      const lines = [`### ข่าวประกาศราชการล่าสุด · ${provinceLabel}`];
      for (const n of ctx.news.slice(0, 4)) {
        const prov = effectiveProvince === 'all' && n.province_slug ? `${formatProvinceShort(n.province_slug)} · ` : '';
        const dt = formatThaiTime(n.published_at);
        lines.push(`- ${prov}**${n.title}** (${n.agency || 'หน่วยงานราชการ'}${dt ? ` · ${dt}` : ''})`);
      }
      sections.push(lines.join('\n'));
    } else if (intents.includes('news')) {
      sections.push(`### ข่าวประกาศราชการ · ${provinceLabel}\n- ยังไม่พบข่าวประกาศล่าสุดในฐานข้อมูลสำหรับพื้นที่นี้`);
    }
  }

  if (intents.includes('oversight') || (intents.includes('finance') && ctx.search.isAudit)) {
    const ov = ctx.oversight || {};
    const hasProvOversight =
      (ov.saoReports?.length || 0) > 0 || (ov.naccItems?.length || 0) > 0 || (ov.saoEntitiesTotal || 0) > 0;
    if (hasProvOversight) {
      const lines = [`### ข้อมูลตรวจสอบ สตง. และ ป.ป.ช. · ${provinceLabel}`];
      if ((ov.saoEntitiesTotal || 0) > 0) {
        lines.push(`- **หน่วยรับตรวจของ สตง.** ในพื้นที่: **${fmtNum(ov.saoEntitiesTotal)} หน่วยงาน** (อปท./ส่วนราชการที่อยู่ในการตรวจสอบของ สตง.จังหวัด)`);
      }
      if ((ov.saoReports?.length || 0) > 0) {
        lines.push(`- **รายงาน/ผลการตรวจสอบ สตง. (${fmtNum(ov.saoReportsTotal)} รายการ)** ตัวอย่างล่าสุด:`);
        for (const r of ov.saoReports.slice(0, 3)) {
          const d = r.record_data || {};
          lines.push(`  - [${d['วันที่'] || '—'}] ${d['หัวข้อรายงานตรวจสอบ'] || ''} (${d['หน่วยงานตรวจสอบ'] || 'สตง.'})`);
        }
      }
      if ((ov.naccItems?.length || 0) > 0) {
        lines.push(`- **ติดตามมติชี้มูล/ตรวจสอบ ป.ป.ช. (${fmtNum(ov.naccTotal)} รายการจากข่าวสาธารณะ)** ตัวอย่างล่าสุด:`);
        for (const r of ov.naccItems.slice(0, 3)) {
          const d = r.record_data || {};
          lines.push(`  - [${d['วันที่'] || '—'} · ${d['หมวดหมู่'] || 'ป.ป.ช.'}] ${d['หัวข้อเรื่อง'] || ''} (${d['แหล่งข่าว'] || ''})`);
        }
        lines.push(`- *หมายเหตุทางกฎหมาย: การชี้มูลของ ป.ป.ช. ยังไม่ถือเป็นที่สุด ผู้ถูกกล่าวหายังเป็นผู้บริสุทธิ์จนกว่าศาลจะมีคำพิพากษาถึงที่สุด*`);
      }
      sections.push(lines.join('\n'));
    } else if ((ov.crossNews?.length || 0) > 0) {
      const lines = [`### ความเคลื่อนไหว สตง. และ ป.ป.ช. · ${provinceLabel}`];
      for (const n of ov.crossNews.slice(0, 6)) {
        const prov = n.province_slug ? `${formatProvinceShort(n.province_slug)} · ` : '';
        lines.push(`- ${prov}**${n.title}** (${n.agency || ''})`);
      }
      lines.push(`- *หมายเหตุ: การชี้มูลของ ป.ป.ช. ยังไม่ถือเป็นที่สุด ผู้ถูกกล่าวหายังเป็นผู้บริสุทธิ์จนกว่าศาลจะมีคำพิพากษาถึงที่สุด*`);
      sections.push(lines.join('\n'));
    }
  }

  if ((ctx.nationalBudget?.ministries?.length || 0) > 0) {
    const lines = [`### งบประมาณแผ่นดินไทย พ.ศ. 2568–2570 (WeVis Open Budget)`];
    for (const m of ctx.nationalBudget.ministries.slice(0, 8)) {
      lines.push(`- ${m['อันดับ']}. **${m['กระทรวง/กลุ่มหน่วยงาน']}**: ปี 2570 **${fmtNum(m['งบปี 2570 (ล้านบาท)'], 2)} ล้านบาท** (ปี 2569: ${fmtNum(m['งบปี 2569 (ล้านบาท)'], 2)} ล้านบาท)`);
    }
    if (ctx.nationalBudget.selectedProvinceRow) {
      const p = ctx.nationalBudget.selectedProvinceRow;
      lines.push(`\n**รายการที่ระบุ${provinceLabel}**`);
      lines.push(`- ปี 2570: **${fmtNum(p['งบที่ระบุจังหวัด ปี 2570 (ล้านบาท)'], 2)} ล้านบาท** (${fmtNum(p['จำนวนรายการปี 2570'])} รายการ) · ปี 2569: ${fmtNum(p['งบที่ระบุจังหวัด ปี 2569 (ล้านบาท)'], 2)} ล้านบาท`);
      lines.push(`- หน่วยรับงบหลัก: ${p['หน่วยรับงบหลักในจังหวัด']}`);
    }
    sections.push(lines.join('\n'));
  }

  if ((ctx.bmaProcurement?.agencies?.length || 0) > 0) {
    const lines = [`### จัดซื้อจัดจ้างและงบประมาณ กทม. (OCDS Publication 158)`];
    for (const a of ctx.bmaProcurement.agencies.slice(0, 5)) {
      lines.push(`- ${a['อันดับ']}. **${a['หน่วยงาน กทม.']}**: สัญญา ${fmtNum(a['จำนวนสัญญา'])} รายการ · มูลค่า **${fmtNum(a['มูลค่าสัญญารวม (ล้านบาท)'], 2)} ล้านบาท**`);
    }
    if ((ctx.bmaProcurement.suppliers?.length || 0) > 0) {
      lines.push(`\n**ผู้รับจ้างมูลค่าสูงสุด (Top 5)**`);
      for (const s of ctx.bmaProcurement.suppliers.slice(0, 5)) {
        lines.push(`- ${s['อันดับ']}. **${s['ชื่อผู้รับจ้าง/ผู้ขาย']}**: **${fmtNum(s['มูลค่าที่ได้รับรวม (ล้านบาท)'], 2)} ล้านบาท** (${fmtNum(s['จำนวนงานที่ชนะประมูล'])} งาน)`);
      }
    }
    sections.push(lines.join('\n'));
  }

  const egp = ctx.egpProcurement || {};
  if (
    egp.provinceSummary ||
    (egp.provinces77?.length || 0) > 0 ||
    (egp.provinceContracts?.length || 0) > 0 ||
    (egp.singleBidder?.length || 0) > 0
  ) {
    const lines = [`### จัดซื้อจัดจ้างภาครัฐ e-GP กรมบัญชีกลาง (ตุลาคม 2569 · 77 จังหวัด)`];
    if (egp.provinceSummary) {
      const p = egp.provinceSummary;
      lines.push(
        `- **${provinceLabel}** (อันดับ **${p['อันดับ']}/77**): **${fmtNum(p['จำนวนสัญญา'])} สัญญา** (${fmtNum(p['จำนวนโครงการ'])} โครงการ) · มูลค่าสัญญารวม **${fmtNum(p['มูลค่าสัญญารวม (ล้านบาท)'], 2)} ล้านบาท** (วงเงินงบประมาณ ${fmtNum(p['วงเงินงบประมาณรวม (ล้านบาท)'], 2)} ล้านบาท)`
      );
      lines.push(
        `- วิธีเฉพาะเจาะจง: ${fmtNum(p['วิธีเฉพาะเจาะจง (สัญญา)'])} สัญญา (${fmtNum(p['วิธีเฉพาะเจาะจง (ล้านบาท)'], 2)} ล้านบาท) · วิธี e-bidding: ${fmtNum(p['วิธี e-bidding (สัญญา)'])} สัญญา (${fmtNum(p['วิธี e-bidding (ล้านบาท)'], 2)} ล้านบาท) · e-bidding ผู้เสนอราคารายเดียว: ${fmtNum(p['e-bidding ผู้เสนอราคารายเดียว (โครงการ)'])} โครงการ`
      );
      if ((egp.provinceContracts?.length || 0) > 0) {
        lines.push(`\n**โครงการ/สัญญามูลค่าสูงสุด (Top 5)**`);
        for (const c of egp.provinceContracts.slice(0, 5)) {
          lines.push(`- ${c['อันดับ']}. **${c['หน่วยงาน']}**: ${String(c['ชื่อโครงการ'] || '').slice(0, 80)} — **${fmtNum(c['มูลค่าสัญญา (บาท)'], 2)} บาท**`);
        }
      }
    } else if ((egp.provinces77?.length || 0) > 0) {
      lines.push(`- ภาพรวมทั้งประเทศเดือนตุลาคม 2569: **199,083 สัญญา** · มูลค่าสัญญารวม **79,243.25 ล้านบาท** (วงเงินงบประมาณ 83,447.26 ล้านบาท)`);
      for (const r of egp.provinces77.slice(0, 8)) {
        lines.push(`- ${r['อันดับ']}. **${r['จังหวัด']}**: ${fmtNum(r['จำนวนสัญญา'])} สัญญา · **${fmtNum(r['มูลค่าสัญญารวม (ล้านบาท)'], 2)} ล้านบาท**`);
      }
    }
    if ((egp.singleBidder?.length || 0) > 0) {
      lines.push(`\n**ตัวอย่างโครงการ e-bidding ผู้เสนอราคารายเดียว (เชิงสถิติ)**`);
      for (const sb of egp.singleBidder.slice(0, 5)) {
        lines.push(`- ${sb['อันดับ']}. [${sb['จังหวัด']}] **${sb['หน่วยงาน']}**: ${String(sb['ชื่อโครงการ'] || '').slice(0, 75)} — **${fmtNum(sb['มูลค่าสัญญา (บาท)'], 2)} บาท**`);
      }
      lines.push(`- *หมายเหตุ: จำนวนผู้เสนอราคารายเดียวเป็นตัวชี้วัดระดับการแข่งขันเชิงสถิติจากข้อมูลเปิดกรมบัญชีกลาง มิได้หมายความหรือกล่าวหาว่ามีการทุจริต*`);
    }
    sections.push(lines.join('\n'));
  }

  if ((ctx.law?.catA2026?.length || 0) > 0 || (ctx.law?.latestNotices?.length || 0) > 0) {
    const lines = [`### ราชกิจจานุเบกษาและกฎหมายไทย (Open Law Data Thailand)`];
    for (const r of (ctx.law.catA2026.length ? ctx.law.catA2026 : ctx.law.latestNotices).slice(0, 6)) {
      lines.push(`- [${r['วันที่ประกาศ']} · ประเภท ${r['ประเภท']}] **${r['ชื่อเรื่อง/กฎหมาย']}**`);
    }
    if ((ctx.law.krisdika2025?.length || 0) > 0) {
      lines.push(`\n**กฎหมายสำนักงานคณะกรรมการกฤษฎีกา ปี 2568 (ตัวอย่าง)**`);
      for (const k of ctx.law.krisdika2025.slice(0, 3)) {
        lines.push(`- [${k['วันที่ประกาศ']}] ${k['ชื่อกฎหมาย']}`);
      }
    }
    sections.push(lines.join('\n'));
  }

  if (
    (ctx.court?.yearlyStats?.length || 0) > 0 ||
    (ctx.court?.topSections?.length || 0) > 0 ||
    (ctx.court?.justices?.length || 0) > 0 ||
    (ctx.court?.cojCorruption?.length || 0) > 0 ||
    (ctx.court?.cojMoneyLaundering?.length || 0) > 0 ||
    (ctx.court?.cojSecurity?.length || 0) > 0 ||
    (ctx.court?.supremeLandmark?.length || 0) > 0 ||
    (ctx.court?.supremeCriminal?.length || 0) > 0 ||
    (ctx.court?.adminLessons?.length || 0) > 0 ||
    (ctx.court?.adminPublications?.length || 0) > 0
  ) {
    if (
      (ctx.court.yearlyStats?.length || 0) > 0 ||
      (ctx.court.topSections?.length || 0) > 0 ||
      (ctx.court.justices?.length || 0) > 0
    ) {
      const lines = [`### ข้อมูลเปิดศาลรัฐธรรมนูญ (สำนักงานศาลรัฐธรรมนูญ · Open Data)`];
      if (ctx.court.yearlyStats.length > 0) {
        lines.push(`\n**สถิติคำวินิจฉัยและคำสั่งรายปีล่าสุด**`);
        for (const y of ctx.court.yearlyStats.slice(0, 4)) {
          const inc = y['จำนวนเรื่องเข้าสู่ศาล'] !== null && y['จำนวนเรื่องเข้าสู่ศาล'] !== undefined ? ` · เรื่องเข้า ${fmtNum(y['จำนวนเรื่องเข้าสู่ศาล'])}` : '';
          lines.push(`- พ.ศ. **${y['ปี พ.ศ.']}**: คำวินิจฉัย **${fmtNum(y['จำนวนคำวินิจฉัย'])} เรื่อง** · คำสั่ง **${fmtNum(y['จำนวนคำสั่ง'])} เรื่อง**${inc}`);
        }
      }
      if (ctx.court.topSections.length > 0) {
        lines.push(`\n**มาตรารัฐธรรมนูญและกฎหมายที่ถูกอ้างอิง**`);
        for (const s of ctx.court.topSections.slice(0, 6)) {
          lines.push(`- อันดับ ${s['อันดับ']}: **${s['กฎหมาย/มาตรารัฐธรรมนูญ']}** (คำวินิจฉัย ${fmtNum(s['จำนวนคำวินิจฉัย'])} / คำสั่ง ${fmtNum(s['จำนวนคำสั่ง'])}, รวม **${fmtNum(s['รวมทั้งหมด'])} ครั้ง**)`);
        }
      }
      if (ctx.court.justices.length > 0) {
        lines.push(`\n**รายชื่อตุลาการศาลรัฐธรรมนูญชุดปัจจุบัน (${ctx.court.justices.length} ท่าน)**`);
        for (const j of ctx.court.justices) {
          lines.push(`- ${j['ลำดับ']}. **${j['ชื่อ-สกุล']}** — ${j['ตำแหน่ง']}`);
        }
      }
      if (ctx.court.durations.length > 0) {
        lines.push(`\n**สรุประยะเวลาพิจารณาคดีล่าสุด**`);
        for (const d of ctx.court.durations.filter((r) => r['ผลการพิจารณาคดี'] !== 'รวม').slice(0, 4)) {
          lines.push(`- ปี ${d['ปี พ.ศ.']} (${d['ผลการพิจารณาคดี']}): **${fmtNum(d['จำนวนเรื่อง'])} เรื่อง** (เสร็จใน < 30 วัน: ${fmtNum(d['น้อยกว่า 30 วัน'])}, < 180 วัน: ${fmtNum(d['น้อยกว่า 180 วัน'])})`);
        }
      }
      sections.push(lines.join('\n'));
    }

    if (
      (ctx.court.cojCorruption?.length || 0) > 0 ||
      (ctx.court.cojMoneyLaundering?.length || 0) > 0 ||
      (ctx.court.cojSecurity?.length || 0) > 0
    ) {
      const lines = [`### ข้อมูลเปิดสำนักงานศาลยุติธรรม (COJ Open Data)`];
      if (ctx.court.cojCorruption.length > 0) {
        lines.push(`\n**สถิติคดีทุจริตตามประมวลกฎหมายอาญา**`);
        for (const r of ctx.court.cojCorruption.slice(0, 9)) {
          lines.push(`- ปี ${r['ปี พ.ศ.']} · **${r['ศาล']}** (${r['ประเภทความผิด']}): ยื่นฟ้อง **${r['ยื่นฟ้องต่อศาล']}** · ถึงที่สุดแล้ว **${r['คดีถึงที่สุดแล้ว']}** ${r['หน่วยวัด']}`);
        }
      }
      if (ctx.court.cojMoneyLaundering.length > 0) {
        lines.push(`\n**สถิติคดีฟอกเงินและการยึดทรัพย์สิน (ปปง.)**`);
        for (const r of ctx.court.cojMoneyLaundering.slice(0, 8)) {
          lines.push(`- ปี ${r['ปี พ.ศ.']} · [${r['หมวดสถิติ']}] ${r['ประเภท/รายละเอียด']}: **${r['จำนวน/มูลค่า']}** ${r['หน่วยวัด']}`);
        }
      }
      if (ctx.court.cojSecurity.length > 0) {
        lines.push(`\n**สถิติคดีความมั่นคงและก่อการร้าย**`);
        for (const r of ctx.court.cojSecurity.slice(0, 6)) {
          lines.push(`- ปี ${r['ปี พ.ศ.']} · [${r['หมวดคดี']}] ${r['ประเภท/ขั้นตอน']} — ${r['รายการ']}: **${r['รวม/จำนวน']}** ${r['หน่วยวัด']}`);
        }
      }
      sections.push(lines.join('\n'));
    }

    if ((ctx.court.supremeLandmark?.length || 0) > 0 || (ctx.court.supremeCriminal?.length || 0) > 0) {
      const lines = [`### คลังคำพิพากษาศาลฎีกาไทย (ThaiLawOnline CC BY 4.0 & TSCC)`];
      if (ctx.court.supremeLandmark.length > 0) {
        lines.push(`\n**คำพิพากษาศาลฎีกาสำคัญ**`);
        for (const r of ctx.court.supremeLandmark.slice(0, 6)) {
          lines.push(`- **ฎีกาที่ ${r['เลขคำพิพากษาฎีกา']}** (${r['ปี พ.ศ.']} · ${r['หมวดคดี']}): ${r['ประเด็นสำคัญ']} [${r['มาตราที่อ้างถึง']}]`);
        }
      }
      if (ctx.court.supremeCriminal.length > 0) {
        lines.push(`\n**ตัวอย่างคำพิพากษาศาลฎีกาคดีอาญา (TSCC)**`);
        for (const r of ctx.court.supremeCriminal.slice(0, 4)) {
          lines.push(`- **ฎีกาที่ ${r['เลขคำพิพากษาฎีกา']}** (${r['ปี พ.ศ.']} · ${r['หมวดคดีอาญา']} · ${r['ผลความผิด']}): ${r['ข้อเท็จจริงโดยย่อ'].slice(0, 140)}…`);
        }
      }
      sections.push(lines.join('\n'));
    }

    if ((ctx.court.adminLessons?.length || 0) > 0 || (ctx.court.adminPublications?.length || 0) > 0) {
      const lines = [`### อุทาหรณ์และแนวคำพิพากษาคดีปกครอง (สำนักงานศาลปกครอง · ACL Library)`];
      for (const r of ctx.court.adminLessons.slice(0, 8)) {
        lines.push(`- [${r['วันที่เผยแพร่']}] **${r['ชื่อเรื่อง/ประเด็นคดีปกครอง']}**`);
      }
      if (ctx.court.adminPublications.length > 0) {
        lines.push(`\n**เอกสารวิชาการและแนวคำวินิจฉัยล่าสุด**`);
        for (const p of ctx.court.adminPublications.slice(0, 4)) {
          lines.push(`- [${p['วันที่เผยแพร่']}] ${p['ชื่อเอกสาร/แนวคำวินิจฉัย']}`);
        }
      }
      sections.push(lines.join('\n'));
    }
  }

  if ((ctx.parliament?.voteEvents?.length || 0) > 0 || (ctx.parliament?.bills?.length || 0) > 0) {
    const lines = [`### รัฐสภา ร่างกฎหมาย และผลลงมติ (WeVis Politigraph)`];
    for (const v of ctx.parliament.voteEvents.slice(0, 5)) {
      lines.push(`- [${v['วันที่ลงมติ']}] **${v['ญัตติ/ร่างกฎหมาย']}** → **${v['ผลการลงมติ']}** (เห็นด้วย ${fmtNum(v['เห็นด้วย'])} / ไม่เห็นด้วย ${fmtNum(v['ไม่เห็นด้วย'])})`);
    }
    if (ctx.parliament.bills.length > 0) {
      lines.push(`\n**ร่างกฎหมายล่าสุด**`);
      for (const b of ctx.parliament.bills.slice(0, 4)) {
        lines.push(`- [${b['วันที่เสนอ']}] ${b['ชื่อร่างกฎหมาย']} (${b['สถานะ']})`);
      }
    }
    sections.push(lines.join('\n'));
  }

  if ((ctx.tourism?.provinceSummary) || (ctx.tourism?.summary77?.length || 0) > 0) {
    const lines = [`### สถิตินักท่องเที่ยวและรายได้ท่องเที่ยว (MOTS · 2568–2569)`];
    if (ctx.tourism.provinceSummary) {
      const p = ctx.tourism.provinceSummary;
      lines.push(`- **${p['จังหวัด']}** (อันดับ ${p['อันดับ']}/77): ปี 2568 ผู้เยี่ยมเยือน **${fmtNum(p['ผู้เยี่ยมเยือน 2568 (คน)'])} คน** · รายได้ **${fmtNum(p['รายได้รวม 2568 (ล้านบาท)'], 2)} ล้านบาท** · เข้าพักเฉลี่ย **${fmtNum(p['อัตราเข้าพักเฉลี่ย 2568 (%)'], 2)}%**`);
      lines.push(`- ปี 2569 (ม.ค.–ก.ย.): ผู้เยี่ยมเยือน **${fmtNum(p['ผู้เยี่ยมเยือน ม.ค.-ก.ย. 2569 (คน)'])} คน** · รายได้ **${fmtNum(p['รายได้ ม.ค.-ก.ย. 2569 (ล้านบาท)'], 2)} ล้านบาท**`);
    } else {
      for (const r of ctx.tourism.summary77.slice(0, 8)) {
        lines.push(`- ${r['อันดับ']}. **${r['จังหวัด']}**: รายได้ปี 2568 **${fmtNum(r['รายได้รวม 2568 (ล้านบาท)'], 2)} ล้านบาท** (${fmtNum(r['ผู้เยี่ยมเยือน 2568 (คน)'])} คน) · ม.ค.–ก.ย. 2569: ${fmtNum(r['รายได้ ม.ค.-ก.ย. 2569 (ล้านบาท)'], 2)} ล้านบาท`);
      }
    }
    sections.push(lines.join('\n'));
  }

  if (ctx.dopaPopulation?.provinceRow || (ctx.dopaPopulation?.summary77?.length || 0) > 0) {
    const lines = [`### สถิติประชากรและครัวเรือน (กรมการปกครอง DOPA)`];
    if (ctx.dopaPopulation.provinceRow) {
      const p = ctx.dopaPopulation.provinceRow;
      lines.push(`- **${p['จังหวัด'] || provinceLabel}**: ประชากร **${fmtNum(p['ประชากรทั้งหมด'])} คน** (ชาย ${fmtNum(p['ประชากรชาย'])} / หญิง ${fmtNum(p['ประชากรหญิง'])}) · บ้าน **${fmtNum(p['จำนวนบ้าน (หลังคาเรือน)'])} หลังคาเรือน**`);
    } else {
      for (const r of ctx.dopaPopulation.summary77.slice(0, 8)) {
        lines.push(`- ${r['อันดับ']}. **${r['จังหวัด']}**: **${fmtNum(r['ประชากรทั้งหมด'])} คน** (${fmtNum(r['จำนวนบ้าน (หลังคาเรือน)'])} หลังคาเรือน)`);
      }
    }
    sections.push(lines.join('\n'));
  }

  if (ctx.mophHdc?.provinceRow || (ctx.mophHdc?.summary77?.length || 0) > 0) {
    const lines = [`### ข้อมูลสาธารณสุข (MOPH HDC Open Data)`];
    if (ctx.mophHdc.provinceRow) {
      const h = ctx.mophHdc.provinceRow;
      lines.push(`- **${h['จังหวัด'] || provinceLabel}** (ปี ${h['ปีงบประมาณ']}): ควบคุมความดันได้ **${h['ความดันควบคุมได้ (%)'] ?? '—'}%** · ควบคุมเบาหวานได้ **${h['เบาหวานควบคุมได้ (%)'] ?? '—'}%** · ผู้ป่วยโรคติดต่อเฝ้าระวัง **${fmtNum(h['ผู้ป่วยโรคติดต่อเฝ้าระวัง'])} ราย**`);
    } else {
      for (const h of ctx.mophHdc.summary77.slice(0, 6)) {
        lines.push(`- **${h['จังหวัด']}**: ความดัน ${h['ความดันควบคุมได้ (%)'] ?? '—'}% · เบาหวาน ${h['เบาหวานควบคุมได้ (%)'] ?? '—'}% · โรคติดต่อ ${fmtNum(h['ผู้ป่วยโรคติดต่อเฝ้าระวัง'])} ราย`);
      }
    }
    sections.push(lines.join('\n'));
  }

  if (ctx.moeEducation?.provinceRow || (ctx.moeEducation?.summary77?.length || 0) > 0) {
    const lines = [`### ข้อมูลการศึกษา (กระทรวงศึกษาธิการ ศธ.)`];
    if (ctx.moeEducation.provinceRow) {
      const e = ctx.moeEducation.provinceRow;
      lines.push(`- **${e['จังหวัด'] || provinceLabel}**: สถานศึกษา **${fmtNum(e['จำนวนสถานศึกษา'])} แห่ง** · นักเรียนกลุ่ม G-code **${fmtNum(e['นักเรียนกลุ่ม G-code'])} คน**`);
    } else {
      for (const e of ctx.moeEducation.summary77.slice(0, 6)) {
        lines.push(`- ${e['อันดับ']}. **${e['จังหวัด']}**: **${fmtNum(e['จำนวนสถานศึกษา'])} แห่ง** (G-code ${fmtNum(e['นักเรียนกลุ่ม G-code'])} คน)`);
      }
    }
    sections.push(lines.join('\n'));
  }

  if (ctx.roadAccidents?.provinceRow || (ctx.roadAccidents?.summary77?.length || 0) > 0) {
    const lines = [`### สถิติผู้เสียชีวิตจากอุบัติเหตุทางถนน (ระบบ 3 ฐาน กรมควบคุมโรค)`];
    if (ctx.roadAccidents.provinceRow) {
      const r = ctx.roadAccidents.provinceRow;
      lines.push(`- **${r['จังหวัด'] || provinceLabel}**: ปี ${r['ปีล่าสุด']} เสียชีวิต **${fmtNum(r['ผู้เสียชีวิตล่าสุด'])} ราย** (จักรยานยนต์ ${r['สัดส่วนจักรยานยนต์ (%)'] ?? '—'}% · อำเภอเสี่ยงสูงสุด: ${r['อำเภอเสี่ยงสูงสุด'] || '—'})`);
    } else {
      for (const r of ctx.roadAccidents.summary77.slice(0, 6)) {
        lines.push(`- ${r['อันดับ']}. **${r['จังหวัด']}**: **${fmtNum(r['ผู้เสียชีวิตล่าสุด'])} ราย** (จักรยานยนต์ ${r['สัดส่วนจักรยานยนต์ (%)'] ?? '—'}%)`);
      }
    }
    sections.push(lines.join('\n'));
  }

  if (intents.includes('finance')) {
    const ds = ctx.search.datasets || [];
    const isAudit = Boolean(ctx.search.isAudit);
    const isCatFallback = Boolean(ctx.search.isCategoryFallback);
    if (isAudit) {
      const lines = [`### ตรวจสอบงบประมาณและการเงิน · ${provinceLabel}`];
      lines.push(
        `- ระบบนี้**ไม่สามารถชี้ว่างบหรือโครงการใด “น่าสงสัย” หรือทุจริต**ได้ เพราะรวบรวมเฉพาะข้อมูลเปิดจากหน่วยงานรัฐ ไม่มีข้อมูลบัญชีรายละเอียดหรือการจัดซื้อจัดจ้างรายสัญญา`
      );
      if (ds.length > 0 && !isCatFallback) {
        lines.push(
          `- แต่พบชุดข้อมูลด้านงบประมาณและรายได้ของ${provinceLabel}ที่เปิดเผยแล้ว **${ds.length} ชุด** ด้านล่าง ใช้ตรวจเทียบตัวเลขต้นทางด้วยตัวเองได้`
        );
      } else if (ds.length > 0 && isCatFallback) {
        lines.push(
          `- ยังไม่พบชุดข้อมูลงบประมาณหรือจัดซื้อจัดจ้างโดยตรงของ${provinceLabel} แต่แสดงชุดข้อมูลหมวดเศรษฐกิจที่ใกล้เคียง **${ds.length} ชุด** ด้านล่าง`
        );
      } else {
        lines.push(
          `- ยังไม่พบชุดข้อมูลงบประมาณหรือการเงินของ${provinceLabel}ในฐานข้อมูลขณะนี้ (หากสลับเป็น **ไทย (${ACTIVE_SLUGS.size} จังหวัด)** จะมีข้อมูลงบประมาณของหลายจังหวัด เช่น พะเยา เชียงใหม่ ลำปาง และน่าน)`
        );
      }
      lines.push(
        `- หากต้องการตรวจสอบจัดซื้อจัดจ้างรายสัญญาหรือความผิดปกติของงบ แนะนำตรวจที่แหล่งทางการโดยตรง ได้แก่ ระบบจัดซื้อจัดจ้างภาครัฐ **e-GP** (` + "`gprocurement.go.th`" + `), ระบบเปิดเผยข้อมูล **ป.ป.ช.** และรายงานตรวจสอบของ **สตง.**`
      );
      sections.push(lines.join('\n'));
    } else if (ds.length === 0) {
      sections.push(
        `### ข้อมูลงบประมาณและการเงิน · ${provinceLabel}\n` +
          `- ยังไม่พบชุดข้อมูลงบประมาณหรือการเงินเปิดเผยของ${provinceLabel}ในระบบขณะนี้\n` +
          `- ลองสลับขอบเขตเป็น **ไทย (${ACTIVE_SLUGS.size} จังหวัด)** เพื่อดูข้อมูลงบประมาณที่มีในจังหวัดอื่น เช่น พะเยา เชียงใหม่ ลำปาง น่าน หรือตรวจข้อมูลจัดซื้อจัดจ้างรายสัญญาได้ที่ระบบ **e-GP** (` + "`gprocurement.go.th`" + `)`
      );
    }
  }

  if (intents.includes('datasets') || (!sections.length && ctx.search.datasets.length > 0)) {
    const ds = ctx.search.datasets || [];
    const tabRows = ctx.search.tabular_records || [];
    if (ds.length > 0) {
      const heading =
        ctx.search.finance && ctx.search.isCategoryFallback
          ? `### ชุดข้อมูลหมวดเศรษฐกิจที่ใกล้เคียง · ${provinceLabel}`
          : ctx.search.finance
            ? `### ชุดข้อมูลงบประมาณและการเงินที่พบ · ${provinceLabel}`
            : `### ชุดข้อมูลที่พบสำหรับ “${ctx.search.query}” · ${provinceLabel}`;
      const lines = [heading];
      for (const item of ds.slice(0, 5)) {
        const prov = effectiveProvince === 'all' ? `${formatProvinceShort(item.province_slug)} · ` : '';
        const org = item.organization || 'หน่วยงานภาครัฐ';
        const fmts = Array.isArray(item.formats) && item.formats.length ? ` [${item.formats.slice(0, 3).join(', ')}]` : '';
        const dt = formatThaiTime(item.source_modified_at || item.updated_at);
        lines.push(`- ${prov}**${item.title}**${fmts} — ${org}${dt ? ` (อัปเดต ${dt})` : ''}`);
      }
      if (tabRows.length > 0) {
        lines.push(`\n**ตัวอย่างข้อมูลแถวตารางที่เกี่ยวข้อง**`);
        for (const row of tabRows.slice(0, 3)) {
          const summary = summarizeRecord(row.record_data) || String(row.row_text || '').slice(0, 120);
          if (summary) lines.push(`- ${summary}`);
        }
      }
      lines.push(`\nกดปุ่มแหล่งอ้างอิงด้านล่างเพื่อเปิดดูไฟล์ดาวน์โหลดและตัวอย่างตารางเต็มได้ทันที`);
      sections.push(lines.join('\n'));
    } else if (intents.includes('datasets') && !intents.includes('finance')) {
      sections.push(
        `### ผลการค้นหาชุดข้อมูล “${ctx.search.query}” · ${provinceLabel}\n` +
          `- ไม่พบชุดข้อมูลที่ตรงกับคำค้นนี้โดยตรง ลองใช้คำสั้นลง เช่น **ข้าว**, **งบประมาณ**, **ขยะ**, **PM2.5**, **เขื่อน**, **ท่องเที่ยว** หรือสลับขอบเขตเป็น “ไทย (${ACTIVE_SLUGS.size} จังหวัด)”`
      );
    }
  }

  if (sections.length === 0) {
    return (
      `### พร้อมช่วยค้นข้อมูลรัฐ · ${provinceLabel}\n` +
      `- สามารถถามเรื่องค่าฝุ่น PM2.5 จุดความร้อนไฟป่า ปริมาณน้ำเขื่อน ระดับน้ำท่า ปริมาณฝน สภาพอากาศ ข่าวราชการ รายงาน Traffy Fondue กทม. หรือค้นหาชุดข้อมูลเปิดและตารางสถิติได้เลย`
    );
  }

  return sections.join('\n\n');
}

