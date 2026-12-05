// 教材获取途径：校园网 / CARSI 授权平台、出版社官方平台、开放获取资源。
//
// 这里只登记"去哪儿能合法拿到这本书"，不提供任何正文链接或下载地址。
// 平台是否可见取决于学校是否订购；标注 needCampus 的必须在校内 IP 或通过
// 学校 VPN / CARSI 认证后访问。

export const CHANNELS = [
  // ---- 高校图书馆聚合平台（需校园网或 CARSI）----
  {
    id: 'wenquan',
    name: '文泉学堂',
    kind: 'campus',
    url: 'https://www.wqxuetang.com/',
    publishers: ['清华大学出版社', '北京大学出版社'],
    note: '整合 31 家大学出版社、6 万余种电子书，理工经管人文为主。需校园网 IP 或学校 VPN / CARSI。各校入口形如 lib-<学校>.wqxuetang.com。',
  },
  {
    id: 'keledge',
    name: '可知电子书平台',
    kind: 'campus',
    url: 'https://www.keledge.com/',
    publishers: [],
    note: '聚合 300 余家出版社、30 余万种电子书，覆盖 14 个学科门类。校园网内注册后最长可获 90 天离校访问权限。',
  },
  {
    id: 'itext',
    name: '爱教材（itext）',
    kind: 'campus',
    url: 'https://www.itextbook.cn/',
    publishers: [],
    note: '教育部外国教材中心电子教材教参平台，引进 McGraw-Hill、Cambridge、Wiley、CRC 等原版教材近 1.6 万种。需校园网 IP 或 VPN。',
  },
  {
    id: 'chaoxing',
    name: '超星数字图书馆',
    kind: 'campus',
    url: 'https://www.chaoxing.com/',
    publishers: [],
    note: '多数高校订购的超星电子书库，可在学校图书馆"数据库导航"里找到入口。',
  },

  // ---- 出版社官方平台 ----
  {
    id: 'hep-ebook',
    name: '高教书苑（高等教育出版社）',
    kind: 'publisher',
    url: 'https://ebook.hep.com.cn/ebooks/index.html#/',
    publishers: ['高等教育出版社'],
    note: '高教社电子教材在线阅读入口，通常只提供在线浏览、不提供下载。',
  },
  {
    id: 'hep-digital',
    name: '云创数字教材平台',
    kind: 'publisher',
    url: 'https://www.icve.com.cn/',
    publishers: ['高等教育出版社'],
    note: '高教社数字教材按需购买，有 180 天、长期等选项。',
  },
  {
    id: 'phei',
    name: '电子工业出版社',
    kind: 'publisher',
    url: 'https://www.phei.com.cn/',
    publishers: ['电子工业出版社'],
    note: '官网提供部分教材的配套资源与在线阅读，部分需购买。',
  },
  {
    id: 'cmp',
    name: '机械工业出版社',
    kind: 'publisher',
    url: 'https://www.cmpbook.com/',
    publishers: ['机械工业出版社'],
    note: '官网教材专区，部分提供样章与配套课件。',
  },
  {
    id: 'sciencepress',
    name: '科学文库（科学出版社）',
    kind: 'publisher',
    url: 'https://book.sciencereading.cn/',
    publishers: ['科学出版社'],
    note: '科学出版社在线全文发布平台，多数高校图书馆订购后可在线阅读。',
  },
  {
    id: 'crup',
    name: '中国人民大学出版社',
    kind: 'publisher',
    url: 'https://www.crup.com.cn/',
    publishers: ['中国人民大学出版社'],
    note: '人大社教材资源与"人大芸窗"数字平台入口。',
  },

  // ---- 公共图书馆 ----
  {
    id: 'nlc',
    name: '中国国家图书馆',
    kind: 'public',
    url: 'https://www.nlc.cn/',
    publishers: [],
    note: '免费注册即可检索书目；馆内终端可阅读大量电子书与数据库，部分资源支持远程访问。',
  },
  // ---- 开放获取资源（不限 IP）----
  {
    id: 'smartedu',
    name: '国家高等教育智慧教育平台',
    kind: 'open',
    url: 'https://higher.smartedu.cn/',
    publishers: [],
    note: '教育部官方开放课程与数字教材资源平台，中国大陆极速直连，免费注册使用。',
  },
  {
    id: 'icourse163',
    name: '中国大学 MOOC（爱课程）',
    kind: 'open',
    url: 'https://www.icourse163.org/',
    publishers: [],
    note: '国内高校精品慕课与配套教材章节导学，中国大陆直连，覆盖大一公共课与 408 专业课。',
  },
  {
    id: 'otl',
    name: 'Open Textbook Library',
    kind: 'open',
    url: 'https://open.umn.edu/opentextbooks',
    publishers: [],
    note: '1300 余本经教师审查的开放教科书，可直接下载 PDF / EPUB，多为英文（海外站点）。',
  },
  {
    id: 'openstax',
    name: 'OpenStax',
    kind: 'open',
    url: 'https://openstax.org/',
    publishers: [],
    note: 'Rice 大学发起的开放教材项目，理工与经管类为主，免费下载。',
  },
  {
    id: 'libretexts',
    name: 'LibreTexts',
    kind: 'open',
    url: 'https://libretexts.org/',
    publishers: [],
    note: '面向高校的开放教材库，覆盖数学、物理、化学、工程等。',
  },
  {
    id: 'doab',
    name: 'DOAB（开放获取图书目录）',
    kind: 'open',
    url: 'https://www.doabooks.org/',
    publishers: [],
    note: '开放获取学术专著目录，可按学科检索。',
  },
  {
    id: 'wikibooks',
    name: '维基教科书',
    kind: 'open',
    url: 'https://zh.wikibooks.org/',
    publishers: [],
    note: '3000 余本教科书，每个页面可导出 PDF；中文资源相对有限。',
  },
];

/** CARSI：不在校园网时也能用学校账号登录知网、万方及各出版社平台 */
export const CARSI = {
  id: 'carsi',
  name: 'CARSI 校外访问',
  kind: 'carsi',
  url: 'https://www.carsi.edu.cn/',
  note: '教育网联邦认证，用学校统一身份账号直接登录已订购的数据库，不需要 VPN。',
};

/**
 * 按出版社与通用规则，给一本书算出获取途径。
 * @returns {{campus: object[], publisher: object[], open: object[], search: object[]}}
 */
export function accessForBook(book) {
  const publisher = String(book.publisher || '');
  const match = (channel) => channel.publishers.some((p) => p && publisher.includes(p));

  const campus = CHANNELS.filter((c) => c.kind === 'campus' && (c.publishers.length === 0 || match(c)));
  const pub = CHANNELS.filter((c) => c.kind === 'publisher' && match(c));
  const open = CHANNELS.filter((c) => c.kind === 'open');
  const publicLibs = CHANNELS.filter((c) => c.kind === 'public');

  const query = book.isbn || `${book.title} ${book.authors || ''}`.trim();
  const search = [
    {
      label: '国家图书馆书目检索',
      url: `http://opac.nlc.cn/F?func=find-b&find_code=WRD&request=${encodeURIComponent(query)}`,
      note: '查全国馆藏与可借阅状态。',
    },
    {
      label: '豆瓣读书',
      url: `https://search.douban.com/book/subject_search?search_text=${encodeURIComponent(query)}`,
      note: '查版本、定价与读者评价。',
    },
  ];

  return {
    campus,
    publisher: pub,
    agency: CARSI,
    open,
    public: publicLibs,
    search,
  };
}

/** 压平成一个链接数组，兼容只看 links 的旧调用方 */
export function flattenAccess(access) {
  const out = [];
  const push = (item, kind) => out.push({ label: item.name || item.label, href: item.url, kind: kind || item.kind, note: item.note || '' });
  for (const channel of access.campus) push(channel);
  push(access.agency, 'carsi');
  for (const channel of access.publisher) push(channel);
  for (const channel of access.open) push(channel);
  for (const channel of (access.public || [])) push(channel);
  for (const item of access.search) push(item, 'library');
  return out;
}
