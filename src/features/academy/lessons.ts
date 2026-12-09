export type AcademyTrack = 'risk' | 'leverage' | 'orderbook';

export type AcademyJumpTarget = 'futures' | 'futures_personal_compare' | 'copy' | 'data';

export interface AcademyLesson {
  id: string;
  number: number;
  track: AcademyTrack;
  trackLabel: string;
  title: string;
  subtitle: string;
  durationMin: number;
  level: '基础' | '进阶' | '实战';
  formulaTitle: string;
  formulaExpr: string;
  sections: {
    heading: string;
    body: string;
  }[];
  pitfalls: string[];
  quiz: {
    question: string;
    options: string[];
    correctIndex: number;
    explanation: string;
  };
  practiceLabel: string;
  practiceTarget: AcademyJumpTarget;
}

export const ACADEMY_TRACK_LABELS: Record<'all' | AcademyTrack, string> = {
  all: '全部 12 课',
  risk: '仓位风控',
  leverage: '杠杆三口径',
  orderbook: '异动盘口',
};

export const ACADEMY_LESSONS: AcademyLesson[] = [
  {
    id: 'lesson-01',
    number: 1,
    track: 'risk',
    trackLabel: '仓位风控',
    title: '等比跟单精度陷阱：步长 stepSize 与 MIN_NOTIONAL',
    subtitle: '为什么小本金按比例跟单经常下单失败或实际杠杆远超预期？',
    durationMin: 4,
    level: '基础',
    formulaTitle: '精度对齐下单数量公式',
    formulaExpr: '建议数量 = floor((参考本金 × 跟单比例 × 实际有效杠杆 / 标的价格) / stepSize) × stepSize',
    sections: [
      {
        heading: '1. 合约最小名义价值与步长约束',
        body: '币安 U 本位永续合约对每个交易对均设有步长（如 BTCUSDT 为 0.001 BTC）和最小名义价值（如 BTCUSDT 为 100 USDT、ETHUSDT 为 20 USDT）。如果直接按带单员仓位等比缩小，结果可能低于最小名义价值而被交易所拒单，或被迫向上取整导致风险翻倍。',
      },
      {
        heading: '2. 量化推演：200 USDT 跟单 BTC 的真实门槛',
        body: '假设带单员动态有效杠杆为 2x，你以 200 USDT 本金、50% 比例跟单 BTCUSDT（现价 96,000），理论名义价值为 200 × 0.5 × 2 = 200 USDT，折合 0.00208 BTC，向下取整为 0.002 BTC（192 USDT，满足 >= 100 USDT）。若比例再降为 20%，名义价值仅 80 USDT，将直接触发低于 MIN_NOTIONAL 警告。',
      },
    ],
    pitfalls: [
      '不要在低于 MIN_NOTIONAL 时强行凑单开仓，这会让你在单笔上被动承担数倍于带单员的仓位权重。',
      '山寨币（如 DOGE/SUI）最小步长为整数张，高频分批 TWAP 拆单时要注意尾差累积。',
    ],
    quiz: {
      question: '若 BTCUSDT 最小名义价值为 100 USDT、步长 0.001 BTC，当前价 96,000，你算出的目标名义价值为 85 USDT，应如何处理？',
      options: [
        '强行补齐到 0.002 BTC 开仓',
        '暂不跟单或适当提高单账户分配本金/跟单比例，避免超配',
        '把杠杆拉满到 125x 再开',
      ],
      correctIndex: 1,
      explanation: '低于最小下单额时强行补齐会破坏等比风控，正确做法是调整分配本金或放弃极小碎单。',
    },
    practiceLabel: '去合约台体验精度算仓器',
    practiceTarget: 'futures',
  },
  {
    id: 'lesson-02',
    number: 2,
    track: 'risk',
    trackLabel: '仓位风控',
    title: '单笔止损红线法则：用止损反推最大可开仓位',
    subtitle: '先定能亏多少钱，再算能开多少张，彻底告别“扛到爆仓才算错”。',
    durationMin: 5,
    level: '基础',
    formulaTitle: '以损定仓核心公式',
    formulaExpr: '最大名义仓位 = (账户权益 × 单笔最大风险比例) / 止损幅度%',
    sections: [
      {
        heading: '1. 为什么先算止损而不是先选杠杆',
        body: '假设你的账户净值为 10,000 USDT，规定单笔最多亏损本金的 2%（即 200 USDT）。如果本单技术止损位距离开仓价为 4%，那么你最多只能持有 200 / 0.04 = 5,000 USDT 的名义仓位（等效 0.5x 有效杠杆），与你在面板上调成 10x 还是 50x 毫无关系。',
      },
      {
        heading: '2. 跟单场景的双重止损防线',
        body: '跟单不仅要看带单员的操作习惯，还要防止“带单员扛单回撤 30%”拖垮自己。在合约台右侧算仓器中输入“止损幅度假设”，即可实时看到假设止损触发时的亏损金额与占本金百分比。',
      },
    ],
    pitfalls: [
      '把“面板杠杆 20x”当成可以满仓 20 倍的理由，忽略一旦 5% 反向波动即归零的数学事实。',
      '在未设止损的情况下分批补仓，导致单笔风险占本金从 2% 失控膨胀到 40%。',
    ],
    quiz: {
      question: '账户本金 5,000 USDT，单笔风险上限 2%（100 USDT），若止损距离为 2.5%，最大名义仓位不应超过多少？',
      options: ['2,000 USDT', '4,000 USDT', '10,000 USDT'],
      correctIndex: 1,
      explanation: '100 / 0.025 = 4,000 USDT，占账户本金的 0.8x 有效杠杆，触发 2.5% 止损恰好亏损 100 USDT。',
    },
    practiceLabel: '在合约台测算止损风险额',
    practiceTarget: 'futures',
  },
  {
    id: 'lesson-03',
    number: 3,
    track: 'risk',
    trackLabel: '仓位风控',
    title: '识别操作时间线：顺势金字塔加仓 vs 逆势马丁扛单',
    subtitle: '同样是“加仓”，盈利加仓与亏损摊薄均价的风险结构截然不同。',
    durationMin: 6,
    level: '进阶',
    formulaTitle: '加仓质量判定准则',
    formulaExpr: '健康加仓: 浮盈垫厚 + 止损上移 + 新均价贴近突破位 | 危险马丁: 逆势加倍 + 无止损 + 强平价逼近现价',
    sections: [
      {
        heading: '1. 从时间线节点看穿交易员风格',
        body: '在跟单详情页的“操作时间线”中，系统把 15 秒内的 TWAP 碎单自动聚合成“首次建多 / 回调加多 / 减多止盈 / 减多防守 / 清仓平仓”。优秀趋势交易员通常在首次建仓盈利后、回调不破前低时加仓，且单次加仓量递减；而马丁格尔玩家往往在浮亏扩大时倍投补仓拉低均价。',
      },
      {
        heading: '2. 为什么马丁曲线看似完美却最致命',
        body: '马丁策略在震荡市中胜率高达 85% 以上，ROI 曲线呈平滑斜线上升，但只要遇到一次单边不回头行情（如宏观数据突袭或连环爆仓瀑布），所有历史利润会在 24 小时内回吐甚至穿仓。',
      },
    ],
    pitfalls: [
      '只看带单员 30 天高胜率和低回撤数字，不点开“操作时间线”和“历史仓位”验证他是不是靠逆势扛单赢回来的。',
      '带单员用自己剩余可用资金无限补保证金扛单，而跟单者固定保证金被提前强平。',
    ],
    quiz: {
      question: '在操作时间线中看到带单员连续 4 次在亏损扩大时以 1x -> 2x -> 4x 数量逆势加仓，最应警惕什么？',
      options: [
        '这是典型的顺势金字塔加仓，应该加大跟单比例',
        '这是典型的逆势马丁摊薄均价，一旦遇到单边趋势将面临断崖式回撤',
        '说明手续费更低',
      ],
      correctIndex: 1,
      explanation: '亏损时成倍加仓会指数级放大强平风险，单边行情来临时极易发生大额亏损或强平。',
    },
    practiceLabel: '去跟单大厅查看操作时间线',
    practiceTarget: 'copy',
  },
  {
    id: 'lesson-04',
    number: 4,
    track: 'risk',
    trackLabel: '仓位风控',
    title: '浮盈滚仓与“纯浮盈 (∞)”账户的回撤边界',
    subtitle: '为什么带单员把本金抽走只留利润跑单时，不能按他的账户权益盲目等比？',
    durationMin: 5,
    level: '实战',
    formulaTitle: '纯浮盈出金识别条件',
    formulaExpr: '静态钱包本金 <= 0 且 动态权益 > 0 => 理论本金杠杆为 ∞（纯利润博弈状态）',
    sections: [
      {
        heading: '1. 本金抽离后的心理与风控不对等',
        body: '不少职业带单员在翻倍后会把初始保证金转出带单账户（导致 static_wallet <= 0），仅留历史已实现利润或未实现浮盈继续博弈，界面中会标出“纯浮盈 (∞)”。此时带单员对回撤的容忍度极高——哪怕全亏完他本金也已落袋。',
      },
      {
        heading: '2. 跟单者的正确应对方式',
        body: '如果你刚进场跟单，你承担的是真金白银的 100% 初始本金风险。面对“纯浮盈 (∞)”账户，务必下调跟单比例（如 0.25x–0.5x），并以他的“总持仓名义价值 / 动态保证金权益”即实际有效杠杆作为参照上限。',
      },
    ],
    pitfalls: [
      '忽视带单员转出利润的行为，按刚开户时的名义比例硬跟，导致自己满仓承担他的“零成本博弈”。',
    ],
    quiz: {
      question: '当系统提示某带单员处于“纯浮盈 (∞)”状态时，代表什么？',
      options: [
        '带单员已经转出全部原始本金以上资金，当前仅用累积利润承担风险',
        '系统数据计算报错',
        '该账户永远不会爆仓',
      ],
      correctIndex: 0,
      explanation: '纯浮盈 (∞) 说明静态钱包净投入 <= 0，带单员处于零本金博弈状态，新进跟单者需特别注意风险不对等。',
    },
    practiceLabel: '去跟单详情核对三口径杠杆',
    practiceTarget: 'copy',
  },
  {
    id: 'lesson-05',
    number: 5,
    track: 'leverage',
    trackLabel: '杠杆三口径',
    title: '杠杆第一口径：面板标称杠杆为何具有欺骗性？',
    subtitle: '拆解币安合约页面右上角“50x / 125x”背后的真实含义。',
    durationMin: 4,
    level: '基础',
    formulaTitle: '全仓模式下标称杠杆的真实作用',
    formulaExpr: '初始保证金占用 = 持仓名义价值 / 面板杠杆 (仅决定保证金占用，不决定强平风险)',
    sections: [
      {
        heading: '1. 面板杠杆只决定“门槛”，不决定“风险”',
        body: '在全仓（Cross）模式下，假设账户里有 100,000 USDT，带单员开了一笔 500,000 USDT 的 BTC 多单。即使他把面板杠杆调成 50x，界面显示占用保证金仅 10,000 USDT（ROE 动辄 +150%），但因为其余 90,000 USDT 也在全仓池里共同抗风险，他的真实账户风险其实只是 5 倍杠杆（500k / 100k）。',
      },
      {
        heading: '2. 反过来：低面板杠杆也可能隐含高风险',
        body: '若同时在 5 个币种上各开 10x 满仓，单币看只有 10x，但账户合并总风险敞口可能依然极高。因此永远不要把单币种“面板杠杆”直接拿来当作跟单倍数。',
      },
    ],
    pitfalls: [
      '看到带单员开 50x 就吓得不敢跟，或者跟着把全仓账户直接按 50x 满仓打满。',
    ],
    quiz: {
      question: '全仓模式下账户保证金余额 100,000 USDT，仅持有一笔名义价值 300,000 USDT、面板设定为 50x 的多单，真实有效杠杆是多少？',
      options: ['50x', '3x', '15x'],
      correctIndex: 1,
      explanation: '全仓下所有保证金共同承担波动，真实有效杠杆 = 总持仓名义价值 / 动态保证金权益 = 300,000 / 100,000 = 3x。',
    },
    practiceLabel: '去跟单详情看真实有效杠杆',
    practiceTarget: 'copy',
  },
  {
    id: 'lesson-06',
    number: 6,
    track: 'leverage',
    trackLabel: '杠杆三口径',
    title: '杠杆第二与第三口径：静态本金名义杠杆 vs 动态权益有效杠杆',
    subtitle: '学会用双分母口径看清带单员是“真低倍稳健”还是“靠浮盈撑着高杠杆”。',
    durationMin: 6,
    level: '进阶',
    formulaTitle: '双口径精确定义',
    formulaExpr: '名义杠杆 = 总持仓名义价值 / 静态钱包本金 | 有效杠杆 = 总持仓名义价值 / 动态保证金权益',
    sections: [
      {
        heading: '1. 两种分母的本质区别',
        body: '动态保证金权益 = 静态钱包余额 + 实时未实现盈亏。当账户大赚 50% 未实现浮盈时，有效杠杆分母变大，看似只有 4.74x；但如果按静态本金算，名义杠杆其实已经达到 7.1x。反之，当账户出现大额浮亏时，动态权益缩水，有效杠杆会自动飙升，逼近强平线。',
      },
      {
        heading: '2. 跟单算仓应该锚定哪一个？',
        body: '新进场跟单时，你账户里没有带单员的历史浮盈垫子，若希望控制初始爆仓风险，应重点关注有效杠杆，并在浮盈较大时参考名义杠杆来打折缩容，避免“带单员浮盈回吐一半没事，你刚进场直接爆亏”。',
      },
    ],
    pitfalls: [
      '把静态钱包余额和动态保证金权益混为一谈，在浮亏扩大时误以为杠杆还很低。',
    ],
    quiz: {
      question: '当带单员某笔多单产生巨大浮亏但尚未平仓时，以下哪项指标会立刻升高发出危险信号？',
      options: ['有效杠杆（分母为动态保证金权益）', '面板标称杠杆', '手续费率'],
      correctIndex: 0,
      explanation: '浮亏直接减少动态保证金权益（分母变小），导致实际有效杠杆急剧抬升，真实反映强平距离在缩短。',
    },
    practiceLabel: '在合约算仓台对比杠杆',
    practiceTarget: 'futures',
  },
  {
    id: 'lesson-07',
    number: 7,
    track: 'leverage',
    trackLabel: '杠杆三口径',
    title: '隐藏持仓穿透原理：订单流水与 All Closed 锚点回放',
    subtitle: '即使带单员在币安页面勾选了“隐藏当前持仓”，我们是如何还原出真实持仓的？',
    durationMin: 6,
    level: '进阶',
    formulaTitle: '确定性持仓重放原则',
    formulaExpr: '当前活跃持仓 = 从最近一次 All Closed 锚点之后，按时间顺序累加净成交量与加权均价',
    sections: [
      {
        heading: '1. 为什么“隐藏持仓”并不是真的黑盒',
        body: '部分带单员会关闭持仓实时展示（positionShow = false），但币安公开接口仍保留最近成交订单流水（order-history）与历史仓位状态（position-history）。系统首先定位每个合约方向的最后一次“All Closed（已全部平仓）”时间戳作为零点锚点，再将锚点之后的每笔成交按开多/平多/开空/平空回放。',
      },
      {
        heading: '2. 超时滑窗与失败隔离保护',
        body: '若某单持有超过 60 天导致开仓单滑出近期订单窗口，系统会自动从状态为非 All Closed 的“进行中仓位记录”回退补全杠杆与持仓基准；同时，若子接口网络失败，绝不返回假空数组，避免触发“误判已平仓”的假电话报警。',
      },
    ],
    pitfalls: [
      '把接口超时当成“带单员清仓了”，这是早期跟单工具最常见的误报元凶。',
    ],
    quiz: {
      question: '在穿透隐藏持仓时，若子接口临时超时返回错误，系统必须如何处理？',
      options: [
        '当作持仓为空并立刻打电话通知清仓',
        '向上返回错误保留上一次缓存基线，不触发虚假平仓警报',
        '自动清空本地数据库',
      ],
      correctIndex: 1,
      explanation: '读取失败代表“状态未知”，绝不能等同于“仓位为空”，必须保留基线等待下次健康轮询。',
    },
    practiceLabel: '去跟单大厅体验隐藏穿透',
    practiceTarget: 'copy',
  },
  {
    id: 'lesson-08',
    number: 8,
    track: 'leverage',
    trackLabel: '杠杆三口径',
    title: '全仓强平价估算与保证金缓冲安全垫',
    subtitle: '在 K 线上同时看到“带单员开仓价”与“估算强平线”，提前避开插针屠宰区。',
    durationMin: 5,
    level: '实战',
    formulaTitle: '简化强平距离估算',
    formulaExpr: '多头估算强平价 ≈ 开仓价 × (1 - max(1 / 有效杠杆 - 0.4%, 0.2%))',
    sections: [
      {
        heading: '1. 为什么 0.4% 维持保证金率 (MMR) 很关键',
        body: '当价格跌破开仓价导致保证金不足以覆盖初始本金 + 维持保证金率（主流大币约 0.4%）时，引擎就会接管强平。因此 20x 有效杠杆并不需要跌 5% 才爆仓，通常下跌约 4.6% 就会触及强平触发价。',
      },
      {
        heading: '2. 把带单员强平线叠画到 K 线图上',
        body: '在“合约”工作台中开启“带单员持仓线”，图表会同步绘出带单员开仓均价虚线与强平估算参考线。如果发现强平参考线恰好落在下方高密度强平磁吸带内，务必保持警惕或降低跟单倍数。',
      },
    ],
    pitfalls: [
      '用 1 / 杠杆 当成绝对安全边际，忽略维持保证金率、资金费扣款和市价强平滑点。',
    ],
    quiz: {
      question: '某合约维持保证金率约为 0.4%，若有效杠杆为 25x，理论上反向波动大约多少就可能接近强平触发线？',
      options: ['约 4.0%', '约 3.6%', '约 10.0%'],
      correctIndex: 1,
      explanation: '1 / 25 - 0.004 = 0.04 - 0.004 = 0.036，即大约 3.6% 就会触发强平线。',
    },
    practiceLabel: '去合约 K 线查看强平参考线',
    practiceTarget: 'futures',
  },
  {
    id: 'lesson-09',
    number: 9,
    track: 'orderbook',
    trackLabel: '异动盘口',
    title: '短线精灵 8 大异动信号：区分真突破与流动性诱多',
    subtitle: '1 分钟急速拉升、主力大单与 24h 极值突破背后的盘口语言。',
    durationMin: 5,
    level: '基础',
    formulaTitle: '异动质量验证三要素',
    formulaExpr: '真实突破 = 价格跨度达标 + 短时成交量倍数放量 (>3.5x) + 主动买单吃单占比上升',
    sections: [
      {
        heading: '1. 为什么单一价格跳水/拉升容易是假动作',
        body: '短线精灵实时监测 1 分钟急速拉升/跳水、5 分钟异动、放量倍增、单笔主力大单（如 >50 万 USDT）、整数关口突破与 24 小时阶段极值。但在流动性稀薄时段，一笔中等市价单也能瞬间拉出 2% 针影。',
      },
      {
        heading: '2. 配合“最新成交”与“盘口聚合”看真伪',
        body: '收到异动电话或置顶弹窗后，切勿无脑追单：先看最新逐笔成交是持续主动买入（绿色）还是瞬间脉冲后立刻出现大额主动砸盘（红色），再看“数据与异动”中的 Taker 主动买卖比是否同步配合。',
      },
    ],
    pitfalls: [
      '把所有的“1m 急速拉升”都当成起飞信号追高，结果正好接在插针最高点。',
    ],
    quiz: {
      question: '收到短线精灵“1m 急速拉升”提醒后，最稳健的二次确认方式是什么？',
      options: [
        '直接市价全仓追多',
        '结合成交量放大倍数、主动买卖比（Taker B/S）及上方强平磁吸带位置综合判断',
        '立刻反向重仓做空',
      ],
      correctIndex: 1,
      explanation: '放量且伴随主动买盘持续净流入时突破更有效；无量脉冲遇到强压力带往往容易回落。',
    },
    practiceLabel: '去数据与异动面板实战复核',
    practiceTarget: 'data',
  },
  {
    id: 'lesson-10',
    number: 10,
    track: 'orderbook',
    trackLabel: '异动盘口',
    title: 'CoinGlass 8 档强平磁吸带：价格为何总去猎杀止损密集区？',
    subtitle: '理解杠杆清算集群如何成为市场短期最有吸引力的流动性池。',
    durationMin: 6,
    level: '进阶',
    formulaTitle: '清算磁吸带分布逻辑',
    formulaExpr: '高倍空单清算带 = 现价上方 (+1%~+8%) | 高倍多单清算带 = 现价下方 (-1%~-8%)',
    sections: [
      {
        heading: '1. 强平单是最刚性的市价流动性',
        body: '在衍生品市场中，做多者在下方 25x/50x/100x 附近存在大量止损和强平单（被迫市价卖出），做空者在上方存在大量空单强平（被迫市价买入）。主力资金往往倾向于先将价格推向清算密度最高的一侧，触发连环爆仓吃完流动性，再决定真正方向。',
      },
      {
        heading: '2. K 线叠图实战用法',
        body: '在合约 K 线图顶部开启“CoinGlass 强平磁吸带”叠加层，避免把止损恰好放在 50x 密集强平带的正中央（最容易被针扫掉），而应放在强平带外侧或等待“爆仓瀑布释放完”后再进场。',
      },
    ],
    pitfalls: [
      '把紧贴着密集多单强平带下方的高倍插针当成真趋势启动，或者把自己的止损精准摆在众人止损堆里。',
    ],
    quiz: {
      question: '如果你计划在支撑位做多，发现支撑位下方 0.8% 处有一条极粗的“50x 多单强平磁吸带”，止损设在哪里更合理？',
      options: [
        '恰好设在磁吸带正上方边缘，一扫就损',
        '要么设在磁吸带外侧并缩小仓位，要么等待向下插针扫完流动性收回后再介入',
        '不设止损',
      ],
      correctIndex: 1,
      explanation: '避开扎堆止损区或等清算流动性释放后介入，可以大幅降低被恶意插针洗出局的概率。',
    },
    practiceLabel: '去合约 K 线叠加强平磁吸带',
    practiceTarget: 'futures',
  },
  {
    id: 'lesson-11',
    number: 11,
    track: 'orderbook',
    trackLabel: '异动盘口',
    title: 'OI 持仓量 × 资金费率 × 主动买卖比三维共振',
    subtitle: '分辨“真资金建仓趋势”与“空头回补假反弹”的衍生品黄金三角。',
    durationMin: 6,
    level: '实战',
    formulaTitle: '量价仓经典四象限',
    formulaExpr: '价涨 + OI 升 = 多头主动新开仓 | 价涨 + OI 降 = 空头止损回补 (反弹易衰竭)',
    sections: [
      {
        heading: '1. OI 持仓量的方向验证作用',
        body: '价格上涨的同时如果合约持仓量（OI）同步大幅抬升，说明有真金白银在持续加杠杆开多；如果价格快速拉升但 OI 反而骤降，往往是高倍空头触发强平或集中平仓回补所致，清算完成后容易失去买盘动能。',
      },
      {
        heading: '2. 资金费率极值警告',
        body: '当某山寨币 8 小时资金费率飙升至 +0.15% 以上或跌破 -0.15% 时，说明单边拥挤度已经极高。在“极端资金费率排行榜”中观察 Top 正/负费率标的，配合 60s 爆仓瀑布，常能提前发现多杀多或轧空拐点。',
      },
    ],
    pitfalls: [
      '在资金费率已经高达 +0.2% 且多空比极端失衡时还满仓追多，不仅承受高额持仓利息，还随时面临插针多杀多。',
    ],
    quiz: {
      question: '当价格快速拉升 4%，但全网持仓量（OI）同步大幅下降，这通常意味着什么？',
      options: [
        '主要是空头平仓/强平回补推动，而非增量多头积极建仓，追高需谨慎',
        '说明现货完全没有卖盘，将无限上涨',
        '意味着资金费率一定会变成 0',
      ],
      correctIndex: 0,
      explanation: '价格上涨伴随 OI 下降代表存量空单平仓离场（Short Covering），缺乏新资金接力时冲高回落风险较大。',
    },
    practiceLabel: '去数据与异动查看 OI 与费率榜',
    practiceTarget: 'data',
  },
  {
    id: 'lesson-12',
    number: 12,
    track: 'orderbook',
    trackLabel: '异动盘口',
    title: '实盘个人仓位对照与偏差复盘清单',
    subtitle: '使用只读 API 对照持仓比例、方向冲突与滑点，打造零漏跟零漏平闭环。',
    durationMin: 5,
    level: '实战',
    formulaTitle: '实盘对照四大核查维度',
    formulaExpr: '方向一致性 -> 等比权重偏差 (weight_diff%) -> 开仓均价滑点 -> 漏跟 / 漏平告警',
    sections: [
      {
        heading: '1. 为什么只看带单员动态还不够？',
        body: '在实盘跟单中，最致命的三类事故是：① 漏平（带单员已清仓你没平）、② 漏跟（错过主升浪核心仓位）、③ 反向冲突或超配（手动干预后导致方向与带单员完全相反，或占比超出目标 2 倍）。',
      },
      {
        heading: '2. 只读 API 的零风险最小权限原则',
        body: '本工具的“个人只读 API 对照”默认关闭，且代码中仅调用只读 GET 账户与风险查询接口，绝不包含任何下单或划转指令。请在币安后台创建 API Key 时仅勾选“读取权限（Enable Reading）”，切勿勾选合约交易或提现权限。',
      },
    ],
    pitfalls: [
      '创建对照用的 API Key 时误勾选“允许合约交易”，违背最小权限原则。',
      '忽略小额“漏平残留仓位”，日积月累变成意料之外的方向敞口。',
    ],
    quiz: {
      question: '配置用于本应用“个人仓位对照”的 Binance API Key 时，应当遵循哪项安全原则？',
      options: [
        '开启“读取 + 合约交易”权限以备不时之需',
        '仅开启“只读权限（Read-Only）”，不勾选任何交易或提现权限',
        '把 API Secret 明文保存在桌面文本中',
      ],
      correctIndex: 1,
      explanation: '仓位对照仅需要只读账户与持仓信息，严格限制为 Read-Only 并在本机加密存储是最安全实践。',
    },
    practiceLabel: '去合约台底部查看个人仓位对照',
    practiceTarget: 'futures_personal_compare',
  },
];
