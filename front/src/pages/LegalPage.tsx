import { Link, useParams } from 'react-router-dom';

const LEGAL_DATE = '2026-12-17';
const LEGAL_VERSION = '1.0';

interface LegalSection {
  heading: string;
  paragraphs: string[];
}

interface LegalDoc {
  title: string;
  subtitle: string;
  sections: LegalSection[];
}

const DOCS: Record<string, LegalDoc> = {
  terms: {
    title: '用户协议',
    subtitle: '请在使用 Poker Hall 前仔细阅读本协议。登录、获取验证码或进入大厅即表示你已阅读并同意本协议。',
    sections: [
      {
        heading: '一、服务说明',
        paragraphs: [
          'Poker Hall 是一个基于德州扑克规则的虚拟筹码在线娱乐平台。平台内的筹码、积分、等级、称号、边框与牌桌主题等均为虚拟娱乐数据，不具有任何现实货币价值。',
          '本平台不支持任何形式的真钱充值、提现、兑换、转账、抽水或现金兑付，也不提供任何博彩或赌博服务。请勿通过任何渠道买卖虚拟筹码或积分。',
        ],
      },
      {
        heading: '二、账号与登录',
        paragraphs: [
          '你可以使用游客身份快速试玩，或通过手机号/邮箱验证码注册登录。你应妥善保管登录凭证与设备，不得出借、转让或与他人共享账号。',
          '因你主动泄露凭证、设备被他人使用或第三方原因导致的账号异常，平台将协助排查，但不承担由此产生的虚拟数据损失。',
        ],
      },
      {
        heading: '三、使用规则',
        paragraphs: [
          '你应遵守所在地法律法规及公序良俗，不得利用本平台从事任何违法违规活动。',
          '禁止在牌局中使用外挂、脚本、自动化工具、多开协同、串通伙牌、恶意拖延、刷分或骚扰他人；禁止在聊天中发布违法、侮辱、色情、广告或欺诈信息。',
          '对违反规则的行为，平台有权视情节采取警告、限制功能、禁止入座、清除违规所得、封禁账号等措施，并保留追究法律责任的权利。',
        ],
      },
      {
        heading: '四、虚拟筹码、积分与道具',
        paragraphs: [
          '每个用户每日首次进入会获得平台赠送的 2,000 虚拟筹码（每日仅发放一次，当日输完或消费完后不会再次补发，次日重新发放）；牌局输赢、在线时长、活动与后台管理员调整均可能导致虚拟筹码、积分或道具数量变化。',
          '虚拟筹码、积分和道具仅限在本平台内娱乐使用，不可兑换现金或实物，不支持退款、转让或变现。平台有权根据运营需要调整获取规则、活动内容与道具配置，并通过公告或页面说明告知。',
        ],
      },
      {
        heading: '五、牌局记录与分享',
        paragraphs: [
          '系统会记录牌局结果、动作、公共牌与底牌信息，用于服务端结算、战绩统计、风控审计、争议处理与牌局回放。',
          '你可以主动将本人参与的一手牌生成公开分享链接。公开页面无需登录即可查看，但会隐藏弃牌玩家的底牌，且不展示分享令牌以外的账号敏感信息。你可以随时在牌局记录中取消分享，取消后原链接立即失效。',
        ],
      },
      {
        heading: '六、服务变更、免责与终止',
        paragraphs: [
          '平台可能因维护、升级、不可抗力或运营调整暂停或变更部分功能；将尽合理努力提前公告并保障虚拟数据安全。',
          '因网络故障、设备故障、第三方服务中断或你违反本协议造成的损失，平台在法律允许的范围内不承担责任。',
          '如你严重违反本协议或法律法规，平台有权限制或终止向你提供服务；你也可以停止使用并联系管理员处理账号数据。',
        ],
      },
      {
        heading: '七、未成年人禁止使用',
        paragraphs: [
          '本平台仅面向年满 18 周岁的成年人。未成年人不得注册、登录或使用本平台。若发现未成年人使用，平台将立即停止服务并限制或注销相关账号。',
        ],
      },
      {
        heading: '八、协议更新与联系',
        paragraphs: [
          `本协议版本 ${LEGAL_VERSION}，更新日期 ${LEGAL_DATE}。协议更新后将在登录页与本页面公布，继续使用即视为接受更新内容。`,
          '如对本协议有疑问、投诉或需要处理账号数据，可通过平台内举报功能或联系管理员反馈。',
        ],
      },
    ],
  },
  privacy: {
    title: '隐私政策',
    subtitle: '我们重视你的个人信息与隐私安全，本政策说明我们收集哪些信息、如何使用以及你享有的权利。',
    sections: [
      {
        heading: '一、我们收集的信息',
        paragraphs: [
          '账号信息：游客随机标识，或注册登录时提供的手机号/邮箱、昵称、头像。验证码仅以哈希形式用于登录校验，并在使用后失效。',
          '设备与安全信息：设备标识（用于登录设备数量限制与账号安全）、浏览器 User-Agent、登录时间；IP 地址等网络信息可能由服务器日志用于安全审计。',
          '游戏与交易记录：牌局参与记录、手牌回放、虚拟筹码与积分流水、在线时长、等级与道具配置、聊天消息及举报记录。',
          '本地存储：为保持登录状态与偏好设置，我们会在你的浏览器 localStorage 中保存登录令牌、设备标识与牌桌皮肤偏好。',
        ],
      },
      {
        heading: '二、信息使用目的',
        paragraphs: [
          '提供登录、入座、牌局结算、战绩查询、排行榜、俱乐部、锦标赛与客服处理等核心功能。',
          '用于安全风控，包括异常登录、设备数量限制、伙牌风险分析、违规行为核查与账号保护。',
          '用于改进产品体验、统计匿名运营指标与发布系统公告。我们不会将你的个人信息用于与上述目的无关的用途。',
        ],
      },
      {
        heading: '三、信息存储与保护',
        paragraphs: [
          '数据存储于平台运营方控制的数据库与缓存服务中，采取访问控制、密码哈希、令牌校验、最小权限管理等措施。',
          '我们仅在实现本政策目的所需的期限内保留信息，法律法规另有要求或为处理争议、风控审计所必需的除外。',
        ],
      },
      {
        heading: '四、信息共享与公开',
        paragraphs: [
          '我们不会出售你的个人信息，也不会向无关第三方提供，除非获得你的同意或法律法规要求。',
          '牌桌内其他玩家可以看到你的昵称、头像、已装备外观、筹码状态及按规则公开的牌局信息。',
          '当你主动生成牌谱分享链接时，任何获得链接的人都可以查看该手牌的公开回放；我们会在公开页面隐藏弃牌玩家的底牌。你可以随时取消分享。',
          '平台管理员基于运维、风控、争议处理与合规需要，可以在后台查看必要的账号、牌局与风控记录。',
        ],
      },
      {
        heading: '五、你的权利',
        paragraphs: [
          '你可以在个人中心查询和更正昵称、头像，查看积分、道具、设备与流水记录。',
          '你可以随时取消牌谱分享；如需注销账号、删除个人信息或复制数据，可通过举报功能或联系管理员提出，我们将在核实身份后依法处理。',
          '部分信息删除后可能影响账号登录或虚拟资产使用，且为履行法定义务或处理纠纷所必需的信息可能在必要期限内保留。',
        ],
      },
      {
        heading: '六、未成年人信息保护',
        paragraphs: [
          '本平台禁止未成年人使用，不会主动收集未成年人个人信息。若监护人发现未成年人注册或使用，请联系管理员，我们将尽快核实并删除相关账号与信息。',
        ],
      },
      {
        heading: '七、政策更新与联系我们',
        paragraphs: [
          `本政策版本 ${LEGAL_VERSION}，更新日期 ${LEGAL_DATE}。更新后将在登录页与本页面公布。`,
          '如对本政策或个人信息处理有疑问，可通过平台内举报功能或联系管理员反馈。',
        ],
      },
    ],
  },
  'anti-addiction': {
    title: '防沉迷与理性娱乐',
    subtitle: 'Poker Hall 倡导健康、适度、理性的娱乐方式。虚拟筹码不代表真实财产，请把它当作轻松的休闲游戏。',
    sections: [
      {
        heading: '一、平台基本立场',
        paragraphs: [
          '本平台仅提供虚拟筹码娱乐体验，不支持任何真钱充值、提现、兑换或抽水。虚拟筹码、积分与道具不能变现，也不能在玩家之间进行现实交易。',
          '平台仅面向年满 18 周岁的成年人，未成年人禁止使用。',
        ],
      },
      {
        heading: '二、健康游戏建议',
        paragraphs: [
          '合理安排游戏时间：建议每连续游戏 45–60 分钟休息 10–15 分钟，避免长时间连续对局影响作息、工作与学习。',
          '设定自我约束：为每次娱乐设定时间与预算上限，不因输赢而追加时间或情绪化决策；不要通过借款、熬夜或影响现实生活的方式参与游戏。',
          '保持理性心态：牌局结果具有随机性，单次输赢不代表能力或价值。出现烦躁、焦虑、失眠或难以停止游戏时，应主动退出并暂时离开平台。',
        ],
      },
      {
        heading: '三、平台辅助措施',
        paragraphs: [
          '个人中心与积分页面会展示在线时长，帮助你了解自己的游戏时间。',
          '平台提供举报、伙牌风控、异常行为检测与管理员干预机制；对违规或异常账号，可采取限制入座、封禁等处理。',
          '如你或身边的人出现沉迷倾向，建议及时与家人朋友沟通，必要时寻求专业心理咨询或医疗机构帮助。',
        ],
      },
      {
        heading: '四、特别提示',
        paragraphs: [
          '本平台不提供任何形式的真钱交易服务，任何声称可以兑换现金、代充或买卖筹码的行为均存在风险，请勿参与并向管理员举报。',
        ],
      },
    ],
  },
  minors: {
    title: '未成年人保护',
    subtitle: 'Poker Hall 严格禁止未成年人注册、登录或使用任何功能。',
    sections: [
      {
        heading: '一、年龄限制',
        paragraphs: [
          '本平台仅向年满 18 周岁的成年人提供虚拟棋牌娱乐服务。未满 18 周岁的未成年人不得注册账号、获取验证码或使用游客试玩。',
          '监护人应妥善保管自己的手机、邮箱与登录设备，避免未成年人冒用成年人身份登录。',
        ],
      },
      {
        heading: '二、发现未成年人的处理',
        paragraphs: [
          '如平台通过举报、核查或其他合理途径发现账号由未成年人使用，将立即限制或终止服务，并视情况限制或注销相关账号、清除虚拟数据。',
          '监护人如需申请处理未成年人账号或数据，可通过平台内举报功能或联系管理员；我们将核实后尽快处理。',
        ],
      },
      {
        heading: '三、共同守护',
        paragraphs: [
          '平台不会主动向未成年人推广或提供任何真钱交易渠道。我们也呼吁家长关注孩子的上网行为，共同营造健康的网络环境。',
        ],
      },
    ],
  },
};

const NAV = [
  { key: 'terms', label: '用户协议' },
  { key: 'privacy', label: '隐私政策' },
  { key: 'anti-addiction', label: '防沉迷与理性娱乐' },
  { key: 'minors', label: '未成年人保护' },
];

export function LegalPage() {
  const { doc } = useParams<{ doc: string }>();
  const current = doc && DOCS[doc] ? DOCS[doc] : null;

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-40 border-b border-[var(--line)] bg-[rgba(8,19,15,0.9)] backdrop-blur">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3">
          <Link to="/" className="flex items-center gap-2">
            <span className="logo-mark !h-8 !w-8 !text-base">♠</span>
            <span className="text-sm font-bold tracking-[0.16em] text-[var(--gold)]">POKER HALL</span>
          </Link>
          <Link to="/login" className="btn btn-ghost btn-sm">
            返回登录
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-6 sm:py-8">
        <div className="mb-5 flex flex-wrap gap-2">
          {NAV.map((item) => (
            <Link
              key={item.key}
              to={`/legal/${item.key}`}
              className={`btn btn-sm ${doc === item.key ? 'btn-gold-fill' : 'btn-ghost'}`}
            >
              {item.label}
            </Link>
          ))}
        </div>

        {!current ? (
          <div className="panel p-8 text-center">
            <div className="text-3xl text-[var(--gold)]">♠</div>
            <h1 className="mt-3 text-xl font-bold">页面不存在</h1>
            <p className="mt-2 text-sm text-[var(--text-1)]">请选择需要查看的协议或规范页面。</p>
            <Link to="/legal/terms" className="btn btn-primary mt-5">
              查看用户协议
            </Link>
          </div>
        ) : (
          <article className="panel p-5 sm:p-8">
            <h1 className="text-2xl font-bold tracking-[0.04em] text-[var(--text-0)]">{current.title}</h1>
            <p className="mt-2 text-sm leading-6 text-[var(--text-1)]">{current.subtitle}</p>
            <div className="mt-2 text-xs text-[var(--text-2)]">
              版本 {LEGAL_VERSION} · 更新及生效日期 {LEGAL_DATE}
            </div>

            <div className="mt-6 space-y-6">
              {current.sections.map((section) => (
                <section key={section.heading}>
                  <h2 className="text-base font-semibold text-[var(--gold)]">{section.heading}</h2>
                  <div className="mt-2 space-y-2">
                    {section.paragraphs.map((para, i) => (
                      <p key={i} className="text-sm leading-7 text-[var(--text-1)]">
                        {para}
                      </p>
                    ))}
                  </div>
                </section>
              ))}
            </div>

            <div className="mt-8 rounded-xl border border-[var(--line)] bg-[var(--gold-soft)] px-4 py-3 text-xs leading-6 text-[#f0d9a6]">
              本平台仅提供虚拟筹码娱乐体验，不支持任何形式的真钱充值、提现、兑换或抽水；未成年人禁止使用。
              理性游戏，请勿沉迷。
            </div>
          </article>
        )}
      </main>
    </div>
  );
}
