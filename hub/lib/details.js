// ============================================================
// 求人の「詳細項目」（4媒体共通・求職者の応募判断に関わるものだけ）
//
//   元にするデータ
//     ・一覧の元データ（毎晩の取り込みで保存済み = job_raw.raw_json）
//     ・詳細の元データ（毎晩、一覧のあとに少しずつ読む = job_details.detail_gz）
//       kintone は一覧に全項目があるので詳細は読まない
//
//   エージェント向けの情報（見送り理由・面接のコツ・紹介手数料・返金規定・支払い条件・
//   エージェントへの伝達事項・推薦数など）は、ここには入れない（他のサービスに渡さないため）。
//   詳細の元データそのものは社内用として保存する（担当者の氏名など個人の情報は除く）。
// ============================================================
import { PREFECTURES as CIRCUS_PREFS, INDUSTRIES as CIRCUS_INDUSTRIES } from '../../worker/circus_master.js'

// 項目の一覧（API・資料の作成にも使う）
export const DETAIL_FIELDS = [
  ['industry', '業種'],
  ['annual_holidays', '年間休日（日数）'],
  ['holidays', '休日・休暇'],
  ['working_hours', '勤務時間'],
  ['overtime', '残業（月平均）'],
  ['monthly_salary_min', '想定月給 下限（万円）'],
  ['monthly_salary_max', '想定月給 上限（万円）'],
  ['salary_detail', '給与の詳細'],
  ['bonus', '賞与'],
  ['benefits', '福利厚生・手当'],
  ['location_detail', '勤務地の詳細'],
  ['relocation', '転勤の可能性'],
  ['smoking', '受動喫煙対策'],
  ['selection_process', '選考の流れ'],
  ['company_employees', '従業員数'],
  ['company_capital', '資本金'],
  ['company_founded', '設立'],
  ['company_listed', '上場区分'],
  ['company_address', '本社所在地'],
  ['company_business', '事業内容'],
]
const MAX_TEXT = 4000

// ---- 小さな道具 ----
const s = (v) => {
  if (v == null) return null
  const t = String(v).replace(/\r\n?/g, '\n').replace(/[ \t\u3000]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  return t ? t.slice(0, MAX_TEXT) : null
}
const join = (...parts) => s(parts.flat().map(s).filter(Boolean).join('\n'))
const num = (v) => {
  if (v == null || v === '') return null
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/[,，\s]/g, ''))
  return Number.isFinite(n) ? n : null
}
const man1 = (v) => { const n = num(v); return n == null || n <= 0 ? null : Math.round(n * 10) / 10 } // 万円（小数1桁）
const label = (map, v) => (v == null ? null : map[String(v)] ?? null)
const labels = (map, arr) => (Array.isArray(arr) ? arr.map((x) => label(map, x)).filter(Boolean) : [])
// 円 → 「3億円」「4,800万円」
function yenText(v) {
  const n = num(v)
  if (n == null || n <= 0) return null
  if (n >= 1e8) { const oku = Math.floor(n / 1e8), m = Math.round((n % 1e8) / 1e4); return `${oku}億${m ? m.toLocaleString() + '万' : ''}円` }
  if (n >= 1e4) return `${Math.round(n / 1e4).toLocaleString()}万円`
  return `${n.toLocaleString()}円`
}
// 文章から年間休日の日数（60〜200日）
export function parseAnnualHolidays(text) {
  if (!text) return null
  const t = String(text).normalize('NFKC')
  const m = t.match(/年間休日(?:数)?\s*[:：]?\s*(?:約|最大)?\s*(\d{2,3})\s*日/) || t.match(/^\s*(\d{2,3})\s*日\s*$/)
  const n = m ? parseInt(m[1], 10) : null
  return n != null && n >= 60 && n <= 200 ? n : null
}
const yearText = (y, m) => (num(y) ? `${num(y)}年${num(m) ? num(m) + '月' : ''}` : null)

// ---- circus の番号 → 名前（circus の公開マスター /api/master/... で確認したもの）----
const C = {
  employees: { 1: '10名未満', 2: '10〜30名', 3: '31〜50名', 4: '51〜100名', 5: '101〜300名', 6: '301〜500名', 7: '501〜1000名', 8: '1001〜5000名', 9: '5001名以上' },
  listed: { 1: '東証プライム', 2: '東証スタンダード', 3: '東証グロース', 4: 'TOKYO PRO Market', 5: '名証プレミア', 6: '名証メイン', 7: '名証ネクスト', 8: '札証本則', 9: '札証アンビシャス', 10: '福証本則', 11: '福証Q-Board', 12: 'その他株式市場', 13: '未上場' },
  relocation: { 1: 'なし', 2: 'あり', 3: '可能性はあるが、最大限考慮' },
  indoorSmoking: { 1: '対策あり', 2: '対策なし' },
  smokeFree: { 1: '禁煙', 2: '喫煙室あり', 3: 'なし（喫煙可）', 4: 'その他' },
  nightShift: { 1: 'あり', 2: 'なし', 3: '状況に応じてある' },
  bonusTimes: { 1: '賞与なし', 2: '業績賞与', 3: '年1回', 4: '年2回', 5: '年3回', 6: '年4回', 7: '年5回', 8: '年6回' },
  bonusLastYear: { 2: '1ヶ月分', 3: '2ヶ月分', 4: '3ヶ月分', 5: '4ヶ月分', 6: '5ヶ月分', 7: '6ヶ月分' },
  vacation: { 1: '年末年始休暇', 2: '夏季休暇', 3: 'GW休暇', 4: '特別休暇', 5: '慶弔休暇', 6: '産休・育休', 7: 'リフレッシュ休暇', 8: '有給休暇', 9: '介護休暇' },
  benefits: { 1: '社会保険完備', 2: '交通費支給', 3: '住宅手当', 4: '社宅・寮', 5: '健康診断', 6: '家族手当', 7: '役職手当', 8: '資格手当', 9: '退職金制度', 10: '資格取得制度', 11: '持株会制度', 12: '社員割引制度' },
  holiday: { 1: '土日祝休み', 2: '土日休み', 3: '週休2日（土日以外）', 4: 'シフト制', 5: 'その他' },
  overtime: { 1: '残業なし', 2: '月平均10時間以下', 3: '月平均20時間以下', 4: '月平均30時間以下', 5: '月平均40時間以下', 6: '月平均50時間以下' },
  salaryType: { 1: '年俸制', 2: '月給制' },
}

function circus(l = {}, d) {
  // 詳細は一覧と同じ形で項目が多い。保存時に一覧と同じ値の項目は省いているので、一覧の元データと重ねて使う
  const j = d ? { ...l, ...d } : l
  const comp = j.company || {}
  const addr = comp.address || {}
  const wh = j.workHours || {}
  const ms = j.expectedMonthlySalary || l.expectedMonthlySalary || {}
  const ind = comp.industries || {}
  const indLabels = [ind.main, ...(Array.isArray(ind.sub) ? ind.sub : [])].map((c) => { const e = CIRCUS_INDUSTRIES[String(c)]; return e ? (typeof e === 'object' ? e.label : e) : null }).filter(Boolean)
  return {
    industry: s([...new Set(indLabels)].join('・')),
    annual_holidays: num(j.numberOfHolidaysPerYear) || parseAnnualHolidays(j.otherHolidaysAndVacations),
    holidays: join(label(C.holiday, j.holidays), labels(C.vacation, j.vacationSystems).join('・'), j.otherHolidaysAndVacations, j.holidaysComments),
    working_hours: join(wh.start || wh.end ? `${wh.start || ''}〜${wh.end || ''}` : null, j.nightTimeShift ? `夜間勤務: ${label(C.nightShift, j.nightTimeShift) || ''}` : null),
    overtime: label(C.overtime, j.averageOvertime),
    monthly_salary_min: man1(ms.min),
    monthly_salary_max: man1(ms.max),
    salary_detail: join(label(C.salaryType, j.salaryType), j.salaryComments, j.annualSalaryExample ? `【年収例】\n${j.annualSalaryExample}` : null),
    bonus: join([label(C.bonusTimes, j.frequencyOfBonusPayments), label(C.bonusLastYear, j.actualBonusPaymentsLastYear) ? `昨年度実績 ${label(C.bonusLastYear, j.actualBonusPaymentsLastYear)}` : null].filter(Boolean).join(' / ')),
    benefits: join(labels(C.benefits, j.benefits).join('・'), j.otherBenefits, j.benefitComments),
    location_detail: join(j.addressDetail, j.locationComments),
    relocation: label(C.relocation, j.relocationProbability),
    smoking: join([label(C.indoorSmoking, j.indoorSmokingPolicy), labels(C.smokeFree, j.smokeFreePolicy).join('・')].filter(Boolean).join(' / '), j.specialNotesAboutSmokeFreePolicy),
    selection_process: s(j.selectionProcess),
    company_employees: label(C.employees, comp.numberOfEmployee),
    company_capital: yenText(comp.capital),
    company_founded: yearText(comp.yearOfEstablishment, comp.monthOfEstablishment),
    company_listed: label(C.listed, comp.listedType),
    company_address: join([addr.zipcode ? `〒${String(addr.zipcode).replace(/^(\d{3})(\d{4})$/, '$1-$2')}` : null, label(CIRCUS_PREFS, addr.prefecture), addr.line1, addr.line2].filter(Boolean).join(' ')),
    company_business: s(comp.businessPlan),
  }
}

const JOBINS_RELOCATION = { N: 'なし', Y: 'あり', MAXIMUM_CONSIDERATION: '可能性はあるが、最大限考慮' } // X は「未定・不明」とみなして入れない
function jobins(l = {}, d) {
  const info = d?.job_info || {}, det = d?.job_detail || {}, cp = d?.company_profile || {}
  const chars = (l.characteristics || info.characteristics || []).map((c) => c && c.name).filter(Boolean)
  const emp = num(cp.number_of_employee)
  return {
    industry: join([cp.industry, cp.sub_industry].filter(Boolean).join(' / ')),
    annual_holidays: parseAnnualHolidays(det.holidays),
    holidays: join(det.holidays, (det.day_off_characteristics || []).join('・')),
    working_hours: s(det.working_hours),
    overtime: s(det.monthly_average_overtime) || s((det.overtime_characteristics || []).join('・')) || s(chars.find((c) => c.includes('残業'))),
    monthly_salary_min: man1(info.min_month_salary),
    monthly_salary_max: man1(info.max_month_salary),
    salary_detail: s(det.salary_desc),
    bonus: s(det.bonus_desc) || (det.bonus === 'N' ? '賞与なし' : null),
    benefits: join(det.benefits, det.allowances, chars.filter((c) => /社宅|家賃|産休|育休|手当/.test(c)).join('・')),
    location_detail: join(det.location_desc, det.location_change_possibility_description),
    relocation: JOBINS_RELOCATION[det.relocation ?? l.relocation] ?? null,
    smoking: s(det.prevent_passive_smoking_description),
    selection_process: join(det.selection_flow, chars.filter((c) => /WEB面接|面接1回|適性テスト/.test(c)).join('・')),
    company_employees: emp ? `${emp.toLocaleString()}名` : s(cp.number_of_employee),
    company_capital: s(cp.capital),
    company_founded: s(cp.estd_date),
    company_listed: s(cp.ipo),
    company_address: s(cp.headquarter_location) || join([cp.postal_code ? `〒${cp.postal_code}` : null, cp.prefecture, cp.city, cp.street_address].filter(Boolean).join(' ')),
    company_business: s(cp.organization_description),
  }
}

function hitolink(l = {}, d) {
  const b = d?.matterBenefit || {}
  const salary = d?.salary || null
  // 「想定給与: 247,000 円 ～ 350,000 円」→ 24.7〜35 万円
  const salaryN = salary ? String(salary).normalize('NFKC') : ''
  const ms = salaryN.match(/(?:想定給与|月給|月額)\s*[:：]\s*([\d,]+)\s*円\s*[～~〜\-]\s*([\d,]+)\s*円/) || salaryN.match(/(?:想定給与|月給|月額)\s*[:：]\s*([\d,]+)\s*円/)
  const otText = [d?.officeHours, salary].filter(Boolean).join('\n').normalize('NFKC')
  const ot = otText.match(/(?:月平均|平均月|月間平均)?残業(?:時間)?\s*[:：]?\s*(?:月)?(?:平均)?\s*(?:約)?\s*(\d{1,3}(?:\.\d)?)\s*(?:時間|h)/i)
  const holDays = num(String(b.holidays || '').replace(/日.*$/, ''))
  const yes = (v) => v === 'あり' || v === true
  const ins = [['健康保険', b.healthInsurance], ['厚生年金', b.pensionInsurance], ['雇用保険', b.employmentInsurance], ['労災保険', b.accidentInsurance]].filter(([, v]) => yes(v)).map(([k]) => k)
  return {
    industry: s(d?.businessType),
    annual_holidays: (holDays >= 60 && holDays <= 200 ? holDays : null) || parseAnnualHolidays(b.vacationNote),
    holidays: join(b.holidays ? `年間休日 ${b.holidays}` : null, l.dayOffWeekendsHolidays ? '土日祝休み' : null, b.vacation ? `有給休暇: ${b.vacation}` : null, b.vacationNote),
    working_hours: s(d?.officeHours),
    overtime: ot ? `月平均${ot[1]}時間` : l.isOvertimeUnder20h === true ? '月平均20時間未満' : null,
    monthly_salary_min: ms ? man1(num(ms[1]) / 10000) : null,
    monthly_salary_max: ms && ms[2] ? man1(num(ms[2]) / 10000) : null,
    salary_detail: s(salary),
    bonus: s(salary ? String(salary).split('\n').filter((x) => /賞与|ボーナス/.test(x)).join('\n') : null),
    benefits: join(
      ins.length ? `社会保険: ${ins.join('・')}` : null,
      yes(b.commutingAllowance) ? `通勤手当あり${b.commutingAllowanceNote ? `（${b.commutingAllowanceNote}）` : ''}` : null,
      yes(b.familyAllowance) ? `家族手当あり${b.familyAllowanceNote ? `（${b.familyAllowanceNote}）` : ''}` : null,
      l.hasHousingAllowance ? '住宅手当あり' : null,
      l.hasMaternityPaternityLeave ? '産休・育休の取得実績あり' : null,
      l.isCarCommutingOk ? '車通勤可' : null,
      l.isDressCodeCasual ? '服装自由' : null,
      yes(b.retirementMoney) || l.hasRetirementSystem ? `退職金制度あり${b.retirementMoneyNote ? `（${b.retirementMoneyNote}）` : ''}` : null,
      b.dormitoryNote, b.additionally),
    location_detail: s(d?.workspaceDetail),
    relocation: l.isNoRelocation === true ? 'なし' : null,
    smoking: s(d?.antiPassiveSmokeEfforts),
    selection_process: s(d?.selectionProcess),
    company_employees: s(d?.employeeCount),
    company_capital: s(d?.capital),
    company_founded: s(d?.establishmentDate),
    company_listed: l.isPublicCompany === true ? '上場企業' : l.isPublicCompany === false ? '未上場' : null,
    company_address: s(d?.address),
    company_business: s(d?.business),
  }
}

function kintone(r = {}) {
  const v = (code) => { const c = r[code]; return c && typeof c === 'object' && 'value' in c ? c.value : c }
  const t = (code) => { const x = v(code); return Array.isArray(x) ? x.map((y) => String(y).replace(/^・/, '')).filter(Boolean).join('・') : s(x) }
  const start = t('勤務開始時間'), end = t('勤務終了時間')
  const bonusTimes = t('年間賞与回数'), bonusLast = t('昨年度賞与実績')
  return {
    industry: join([...new Set([t('メイン業種_大分類_'), t('メイン業種_詳細_'), t('サブ業種_大分類_'), t('サブ業種_詳細_')].filter((x) => x && !/^[A-Z]{1,3}\d+$/.test(x)))].join(' / ')),
    annual_holidays: num(v('年間休日')),
    holidays: join(t('休日'), t('休暇制度'), t('その他の休日休暇'), t('休日休暇に関する補足情報')),
    working_hours: join(t('勤務時間') || (start || end ? `${start || ''}〜${end || ''}` : null), t('夜間勤務') ? `夜間勤務: ${t('夜間勤務')}` : null),
    overtime: t('月間平均残業時間'),
    monthly_salary_min: man1(v('想定月収_下限_')),
    monthly_salary_max: man1(v('想定月収_上限_')),
    salary_detail: join(t('給与形態'), t('給与条件に関する補足情報'), t('年収例') ? `【年収例】\n${t('年収例')}` : null),
    bonus: join([bonusTimes ? `年${String(bonusTimes).normalize('NFKC').replace(/^年/, '')}` : null, bonusLast ? `昨年度実績 ${bonusLast}` : null].filter(Boolean).join(' / ')),
    benefits: join(t('福利厚生・諸手当'), t('その他の福利厚生・諸手当'), t('福利厚生・諸手当に関する補足情報')),
    location_detail: join(t('勤務地住所'), t('勤務地・勤務時間に関する補足情報')),
    relocation: t('転勤の可能性'),
    smoking: join(t('受動喫煙対策について'), t('屋内の受動喫煙対策に関する特記事項')),
    selection_process: t('選考フロー'),
    company_employees: t('従業員数'),
    company_capital: yenText(v('資本金')),
    company_founded: num(v('設立年_西暦_')) ? `${num(v('設立年_西暦_'))}年` : null,
    company_listed: t('上場区分'),
    company_address: t('住所'),
    company_business: join(t('事業内容'), t('事業内容と今後の事業展開')),
  }
}

// 一覧の元データ（＋あれば詳細の元データ）から、共通の詳細項目を作る
export function extractDetails(source, listRaw, detailRaw = null) {
  let out
  try {
    if (source === 'circus') out = circus(listRaw || {}, detailRaw)
    else if (source === 'jobins') out = jobins(listRaw || {}, detailRaw)
    else if (source === 'hitolink') out = hitolink(listRaw || {}, detailRaw)
    else if (source === 'kintone') out = kintone(listRaw || {})
    else out = {}
  } catch { out = {} }
  const res = {}
  for (const [k] of DETAIL_FIELDS) res[k] = out[k] ?? null
  return res
}

// 詳細の元データから、個人の情報（媒体側の担当者の氏名など）を除いて保存する
export function stripPersonal(source, d) {
  if (!d || typeof d !== 'object') return d
  const o = JSON.parse(JSON.stringify(d))
  if (source === 'circus') {
    if (o.jobPostOwnerCompany) { delete o.jobPostOwnerCompany.assignees; delete o.jobPostOwnerCompany.assigneeDetails }
    delete o.assignees
    if (o.agentOnlyInfo) delete o.agentOnlyInfo.recentJobOffers // 最近の内定者（年齢・経歴）
  }
  if (source === 'jobins') { delete o.keep_list }
  return o
}

// circus・ヒトリンクの詳細は一覧と重なる項目が多い（仕事内容など長い文章）。一覧と同じ値の項目は保存しない（容量節約）
export function dropSameAsList(source, d, listRaw) {
  if (!['circus', 'hitolink'].includes(source) || !d || !listRaw) return d
  const o = {}
  for (const [k, v] of Object.entries(d)) if (JSON.stringify(v) !== JSON.stringify(listRaw[k])) o[k] = v
  return o
}
