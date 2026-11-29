        <div class="section-label">获取途径</div>
        <p class="tiny muted" style="margin-bottom:10px">
          本馆只收书目与章节信息，不提供教材正文。下面按「校园网 / CARSI → 出版社官方 → 开放获取 → 馆藏检索」排列，能否打开取决于你学校是否订购。
        </p>

        ${renderAccessGroup('校园网 / CARSI', deg['campus'], '需在校园网 IP 内，或用学校 VPN / CARSI 账号认证。')}
        ${renderAccessGroup('出版社官方', deg['publisher'], '出版社自建平台，部分提供在线阅读或需购买。')}
        ${renderAccessGroup('开放获取（免费）', deg['open'], '不限 IP，可直接阅读或下载，多为英文。')}
        ${renderAccessGroup('馆藏与版本检索', deg['search'], '查全国馆藏、版本与定价。')}
      </div>
