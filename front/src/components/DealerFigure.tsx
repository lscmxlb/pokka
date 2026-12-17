export type DealerAction = 'idle' | 'deal' | 'reveal' | 'payout';

export function DealerFigure({
  action = 'idle',
  compact = false,
}: {
  action?: DealerAction;
  compact?: boolean;
}) {
  const animCls =
    action === 'deal'
      ? 'bj-dealer-deal'
      : action === 'reveal'
        ? 'bj-dealer-reveal'
        : action === 'payout'
          ? 'bj-dealer-payout'
          : 'bj-dealer-idle';
  return (
    <div className={`bj-dealer ${compact ? 'bj-dealer-compact' : ''} ${animCls}`} data-dealer-action={action}>
      <div className="bj-dealer-glow" aria-hidden="true" />
      <svg viewBox="0 0 220 270" className="bj-dealer-svg" role="img" aria-label="美女荷官">
        <defs>
          <radialGradient id="bjSkin" cx="50%" cy="38%" r="65%">
            <stop offset="0%" stopColor="#ffe9d6" />
            <stop offset="65%" stopColor="#f8cdb4" />
            <stop offset="100%" stopColor="#e5a98f" />
          </radialGradient>
          <linearGradient id="bjHair" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#4a2a26" />
            <stop offset="55%" stopColor="#2b1616" />
            <stop offset="100%" stopColor="#190d10" />
          </linearGradient>
          <linearGradient id="bjVest" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#1b1a24" />
            <stop offset="100%" stopColor="#0c0c13" />
          </linearGradient>
          <linearGradient id="bjGold" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#ffe6a8" />
            <stop offset="50%" stopColor="#d4a853" />
            <stop offset="100%" stopColor="#9a6f2a" />
          </linearGradient>
          <linearGradient id="bjDress" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#7a1f32" />
            <stop offset="100%" stopColor="#3c0d1a" />
          </linearGradient>
        </defs>

        <ellipse cx="110" cy="252" rx="86" ry="14" fill="rgba(0,0,0,0.35)" />

        {/* long hair behind shoulders */}
        <path
          d="M66 70 C48 92 44 132 50 166 C54 186 66 200 78 204 C70 174 72 142 80 118 Z"
          fill="url(#bjHair)"
        />
        <path
          d="M154 70 C172 92 176 132 170 166 C166 186 154 200 142 204 C150 174 148 142 140 118 Z"
          fill="url(#bjHair)"
        />

        {/* shoulders / dress */}
        <path
          d="M58 176 C70 160 90 154 110 154 C130 154 150 160 162 176 L178 252 L42 252 Z"
          fill="url(#bjDress)"
        />
        {/* white shirt */}
        <path d="M86 162 L110 206 L134 162 C126 156 118 154 110 154 C102 154 94 156 86 162 Z" fill="#fff8ee" />
        <path d="M110 206 L100 252 L120 252 Z" fill="#f3e7d6" opacity="0.9" />
        {/* vest */}
        <path
          d="M58 176 C72 162 84 158 88 164 L104 208 L92 252 L42 252 Z"
          fill="url(#bjVest)"
        />
        <path
          d="M162 176 C148 162 136 158 132 164 L116 208 L128 252 L178 252 Z"
          fill="url(#bjVest)"
        />
        <path d="M58 176 C72 162 84 158 88 164" fill="none" stroke="url(#bjGold)" strokeWidth="2.5" />
        <path d="M162 176 C148 162 136 158 132 164" fill="none" stroke="url(#bjGold)" strokeWidth="2.5" />
        <circle cx="80" cy="196" r="3" fill="url(#bjGold)" />
        <circle cx="84" cy="220" r="3" fill="url(#bjGold)" />
        <circle cx="140" cy="196" r="3" fill="url(#bjGold)" />
        <circle cx="136" cy="220" r="3" fill="url(#bjGold)" />

        {/* neck */}
        <path d="M98 138 L96 162 C102 168 118 168 124 162 L122 138 Z" fill="#e9b49c" />
        <path d="M98 152 C104 158 116 158 122 152 L123 160 C116 166 104 166 97 160 Z" fill="rgba(160,82,70,0.22)" />

        {/* collar + bowtie */}
        <path d="M88 160 L110 174 L98 186 Z" fill="#fffdf8" />
        <path d="M132 160 L110 174 L122 186 Z" fill="#fffdf8" />
        <path d="M110 176 L94 168 L94 188 Z" fill="#8f1f36" />
        <path d="M110 176 L126 168 L126 188 Z" fill="#8f1f36" />
        <circle cx="110" cy="178" r="5" fill="#d4a853" />

        {/* face */}
        <ellipse cx="110" cy="98" rx="34" ry="42" fill="url(#bjSkin)" />
        {/* ears */}
        <ellipse cx="77" cy="102" rx="6" ry="10" fill="#f3bea5" />
        <ellipse cx="143" cy="102" rx="6" ry="10" fill="#f3bea5" />
        {/* earrings */}
        <circle cx="77" cy="114" r="3.2" fill="url(#bjGold)" />
        <circle cx="143" cy="114" r="3.2" fill="url(#bjGold)" />

        {/* hair top + side bangs */}
        <path
          d="M74 92 C72 54 90 38 112 38 C138 38 150 58 146 96 C142 80 136 68 128 60 C118 74 96 80 82 76 C78 82 76 86 74 92 Z"
          fill="url(#bjHair)"
        />
        <path
          d="M80 72 C84 60 92 54 102 52 C94 62 90 72 90 86 C86 82 82 78 80 72 Z"
          fill="url(#bjHair)"
        />
        <path
          d="M128 60 C138 66 144 78 146 94 C148 112 144 132 136 146 C146 126 144 96 138 82 C134 74 132 66 128 60 Z"
          fill="url(#bjHair)"
        />
        <path
          d="M112 38 C124 40 132 46 138 56 C130 48 120 44 110 44 Z"
          fill="rgba(255,220,190,0.16)"
        />

        {/* brows */}
        <path d="M90 88 C95 84 102 84 106 86" fill="none" stroke="#3a2220" strokeWidth="2.4" strokeLinecap="round" />
        <path d="M114 86 C119 84 126 84 130 88" fill="none" stroke="#3a2220" strokeWidth="2.4" strokeLinecap="round" />

        {/* eyes */}
        <g>
          <path d="M89 99 C94 93 103 93 108 99 C103 103 94 103 89 99 Z" fill="#fffdf9" />
          <circle cx="98.5" cy="98.6" r="4" fill="#3b5b52" />
          <circle cx="98.5" cy="98.6" r="2" fill="#101c19" />
          <circle cx="100" cy="97.1" r="1.2" fill="#ffffff" />
          <path d="M88 98 C94 92 103 92 109 98" fill="none" stroke="#2c1918" strokeWidth="2.2" strokeLinecap="round" />
          <path d="M91 95.5 L88 93.5" stroke="#2c1918" strokeWidth="1.5" strokeLinecap="round" />
        </g>
        <g>
          <path d="M112 99 C117 93 126 93 131 99 C126 103 117 103 112 99 Z" fill="#fffdf9" />
          <circle cx="121.5" cy="98.6" r="4" fill="#3b5b52" />
          <circle cx="121.5" cy="98.6" r="2" fill="#101c19" />
          <circle cx="123" cy="97.1" r="1.2" fill="#ffffff" />
          <path d="M111 98 C117 92 126 92 132 98" fill="none" stroke="#2c1918" strokeWidth="2.2" strokeLinecap="round" />
          <path d="M129 95.5 L132 93.5" stroke="#2c1918" strokeWidth="1.5" strokeLinecap="round" />
        </g>

        {/* nose */}
        <path d="M110 102 C109 108 108 111 111 113" fill="none" stroke="rgba(170,95,80,0.55)" strokeWidth="1.8" strokeLinecap="round" />
        {/* blush */}
        <ellipse cx="90" cy="112" rx="7" ry="4" fill="rgba(240,130,130,0.22)" />
        <ellipse cx="130" cy="112" rx="7" ry="4" fill="rgba(240,130,130,0.22)" />
        {/* lips */}
        <path d="M103 121 C107 119 110 120 111 122 C112 120 115 119 119 121 C116 126 106 126 103 121 Z" fill="#c54558" />
        <path d="M105 123 C108 126 114 126 117 123 C114 128 108 128 105 123 Z" fill="#e06a78" opacity="0.85" />

        {/* name badge */}
        <rect x="126" y="200" width="30" height="14" rx="3" fill="url(#bjGold)" />
        <text x="141" y="210" textAnchor="middle" fontSize="7.5" fontWeight="700" fill="#231709" fontFamily="Georgia, serif">
          DEALER
        </text>

        {/* left arm static holding card shoe */}
        <path d="M62 180 C44 194 40 212 52 228 L72 228 C66 214 68 200 76 190 Z" fill="#14131b" />
        <rect x="30" y="214" width="44" height="22" rx="6" transform="rotate(-12 30 214)" fill="#221b1a" stroke="url(#bjGold)" strokeWidth="2" />
        <rect x="34" y="217" width="36" height="16" rx="4" transform="rotate(-12 34 217)" fill="#2f5d4e" opacity="0.9" />

        {/* animated right arm dealing cards */}
        <g className="bj-dealer-arm">
          <path d="M158 180 C176 190 186 206 178 224 L160 228 C164 214 158 202 148 192 Z" fill="#14131b" />
          <circle cx="170" cy="228" r="9" fill="#f8cdb4" />
          <rect
            x="168"
            y="218"
            width="24"
            height="34"
            rx="4"
            transform="rotate(12 168 218)"
            fill="#fffdf7"
            stroke="rgba(20,24,28,0.45)"
            strokeWidth="1.5"
          />
          <text
            x="183"
            y="241"
            textAnchor="middle"
            fontSize="14"
            fontWeight="900"
            fill="#c62828"
            transform="rotate(12 180 236)"
            fontFamily="Georgia, serif"
          >
            A♥
          </text>
        </g>
      </svg>
      <div className="bj-dealer-label">
        <span className="bj-dealer-dot" />
        荷官 · 小雅
      </div>
    </div>
  );
}
