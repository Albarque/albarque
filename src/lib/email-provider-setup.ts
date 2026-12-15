import type { MailProvider, MailProviderAvailability } from "./email-accounts";
export function mailProviderSetup(provider: MailProvider, language: string | boolean) {
  const text = (en: string, cn: string, ja: string) => language === "ja" ? ja : language === "zh-CN" || language === true ? cn : en;
  const names: Record<MailProvider, string> = {
    gmail: "Gmail",
    outlook: "Outlook / Microsoft 365",
    yahoo: "Yahoo Mail",
    yahoo_japan: "Yahoo! JAPAN",
    qq: text("QQ Mail", "QQ 邮箱", "QQメール"),
    "163": text("NetEase Mail (163)", "网易邮箱（163）", "NetEaseメール（163）"),
    "126": text("NetEase Mail (126)", "网易邮箱（126）", "NetEaseメール（126）"),
    imap: text("Other email", "其他邮箱", "その他のメール"),
  };
  const netease = provider === "163" || provider === "126";
  const neteaseName = provider === "126" ? text("NetEase 126 Mail", "网易 126 邮箱", "NetEase 126メール") : text("NetEase Mail", "网易邮箱", "NetEaseメール");
  const authorization = netease || provider === "qq";
  const helpUrl =
    provider === "yahoo"
      ? "https://login.yahoo.com/account/security"
      : provider === "yahoo_japan"
        ? "https://support.yahoo-net.jp/SccMail/s/article/H000010040"
        : provider === "qq"
          ? "https://wx.mail.qq.com/"
          : netease
            ? `https://mail.${provider}.com/`
            : null;
  const steps =
    provider === "yahoo"
      ? [
          text(
            "Open Yahoo Account Security and choose Generate app password.",
            "打开 Yahoo 账户安全设置，选择生成应用密码。", "Yahooのアカウントセキュリティを開き、アプリパスワードの生成を選択します。",
          ),
          text(
            "Name it Albarque, generate the password, and paste it below.",
            "命名为 Albarque，生成密码并粘贴到下方。", "名前をAlbarqueにし、生成したパスワードを下に貼り付けます。",
          ),
        ]
      : provider === "yahoo_japan"
        ? [
            text(
              "In Yahoo! JAPAN Mail settings, open IMAP/POP/SMTP access and allow access from external services.",
              "在 Yahoo! JAPAN 邮箱设置中打开 IMAP/POP/SMTP 访问，允许外部服务访问。", "Yahoo! JAPANメールの設定で「IMAP/POP/SMTPアクセス」を開き、外部サービスからのアクセスを許可します。",
            ),
            text(
              "Enable IMAP and SMTP and save. Set a Yahoo! JAPAN password if you do not have one, then enter it below.",
              "启用 IMAP 和 SMTP 并保存。如果尚未设置 Yahoo! JAPAN 密码，请先设置，再填入下方。", "IMAPとSMTPを有効にして保存します。Yahoo! JAPANのパスワードを設定していない場合は設定し、下に入力してください。",
            ),
          ]
        : netease
          ? [
              text(
                `Open ${neteaseName} using the link below and sign in to your mailbox.`,
                `点击下方链接，登录你的${neteaseName}。`, `下のリンクから${neteaseName}を開き、メールボックスにログインします。`,
              ),
              text(
                "Click Settings → POP3/SMTP/IMAP, then enable IMAP/SMTP service.",
                "点击「设置」→「POP3/SMTP/IMAP」，开启「IMAP/SMTP 服务」。", "設定から「POP3/SMTP/IMAP」を開き、IMAP/SMTPサービスを有効にします。",
              ),
              text(
                "Choose Add authorization password, follow NetEase's verification steps, then copy the generated authorization code and paste it below.",
                "点击「新增授权密码」，按网易提示完成验证，复制生成的「授权码」，回到这里粘贴到下方。", "認証パスワードの追加を選択し、NetEaseの案内に従って本人確認を行います。生成された認証コードを下に貼り付けてください。",
              ),
            ]
        : provider === "qq"
          ? [
              text(
                "Sign in to QQ Mail on the web. Open Settings → Account and security → Security settings (or Settings → Account in the classic version).",
                "登录 QQ 邮箱网页版，进入「设置」→「账号与安全」→「安全设置」（旧版为「设置」→「账户」）。", "ブラウザーでQQメールにログインします。設定の「アカウントとセキュリティ」から「セキュリティ設定」を開きます。旧版では設定の「アカウント」を開きます。",
              ),
              text(
                "Enable IMAP/SMTP service, choose Generate authorization code, and complete QQ Mail's security verification.",
                "开启「IMAP/SMTP 服务」，点击「生成授权码」，按 QQ 邮箱提示完成安全验证。", "IMAP/SMTPサービスを有効にし、認証コードの生成を選びます。QQメールの案内に従って本人確認を行ってください。",
              ),
              text(
                "Paste the generated authorization code below, not the SMS verification code or your normal login password.",
                "将生成的授权码粘贴到下方，不要输入短信验证码或平时的登录密码。", "生成された認証コードを下に貼り付けます。SMSの確認コードや普段のログインパスワードは入力しないでください。",
              ),
            ]
          : [
              text(
                "Get your IMAP/SMTP settings and the password required for email apps from your provider.",
                "向服务商获取 IMAP/SMTP 设置和邮件应用所需的密码。", "IMAP/SMTPの設定とメールアプリ用のパスワードを、メールサービス側で確認します。",
              ),
            ];
  return {
    name: names[provider],
    helpUrl,
    credentialIntro: provider === "qq"
      ? text(
          "QQ Mail connects using your full email address and an authorization code generated for email apps such as Albarque.",
          "QQ 邮箱通过完整邮箱地址和授权码连接。授权码是 QQ 邮箱专门给 Albarque 这类邮件应用使用的独立密码。", "QQメールを接続するには、メールアドレス全体と、Albarqueなどのメールアプリ用に生成した認証コードが必要です。",
        )
      : netease
      ? text(
          `An authorization code is a separate password ${neteaseName} generates for email apps such as Albarque.`,
          `授权码是${neteaseName}专门给 Albarque 这类邮件应用使用的独立密码，需要先去邮箱生成。`, `認証コードは、${neteaseName}がAlbarqueなどのメールアプリ用に発行する専用パスワードです。`,
        )
      : null,
    helpLabel: provider === "qq"
      ? text("Open QQ Mail to get an authorization code ↗", "前往 QQ 邮箱获取授权码 ↗", "QQメールで認証コードを取得する ↗")
      : netease
      ? text(`Open ${neteaseName} to get an authorization code ↗`, `前往${neteaseName}获取授权码 ↗`, `${neteaseName}で認証コードを取得する ↗`)
      : null,
    helpHint: provider === "qq"
      ? text(
          "Opens QQ Mail in a new tab. Generate your authorization code there, then return here to connect. Server settings are filled in automatically.",
          "将在新标签页打开 QQ 邮箱；生成授权码后回到这里连接，收发服务器设置已自动填写。", "QQメールを新しいタブで開きます。認証コードを生成してからここに戻って接続してください。サーバー設定は自動入力されます。",
        )
      : netease
      ? text(
          `Opens ${neteaseName} in a new tab. Generate your code, then return here with your full email address. IMAP/SMTP server settings are filled in automatically.`,
          `将在新标签页打开${neteaseName}；生成授权码后，回到这里填写完整邮箱地址和授权码，IMAP/SMTP 服务器设置已自动填写。`, `${neteaseName}を新しいタブで開きます。認証コードを生成してからここに戻り、メールアドレス全体を入力してください。IMAP/SMTPの設定は自動入力されます。`,
        )
      : null,
    steps,
    credentialLabel:
      provider === "yahoo_japan"
        ? text("Yahoo! JAPAN password", "Yahoo! JAPAN 密码", "Yahoo! JAPANのパスワード")
        : authorization
          ? text("Authorization code", "授权码", "認証コード")
          : provider === "yahoo"
            ? text("App password", "应用密码", "アプリパスワード")
            : text("Authorization code / app password", "授权码 / 应用密码", "認証コードまたはアプリパスワード"),
    credentialHelp:
      provider === "imap"
        ? text(
            "Use the credential your provider requires for IMAP/SMTP. Some providers require a generated app password.",
            "使用服务商要求的 IMAP/SMTP 凭据，部分服务商需要生成应用密码。", "メールサービスがIMAP/SMTP用に指定する認証情報を使ってください。アプリパスワードの生成が必要な場合があります。",
          )
        : provider === "yahoo_japan"
          ? text(
              "Yahoo Japan uses its own password and external-access settings, separate from international Yahoo Mail.",
              "Yahoo Japan 使用独立的密码和外部访问设置，与国际版 Yahoo Mail 不同。", "Yahoo! JAPANメールでは、海外版Yahoo Mailとは異なるパスワードと外部アクセス設定を使います。",
            )
          : provider === "qq"
            ? text(
                "Paste the authorization code generated in QQ Mail, not your QQ login password or an SMS verification code.",
                "粘贴在 QQ 邮箱中生成的授权码，不是 QQ 登录密码，也不是短信验证码。", "QQメールで生成した認証コードを貼り付けてください。QQのログインパスワードやSMSの確認コードは使えません。",
              )
          : netease
            ? text(
                "Paste the authorization code you copied from NetEase Mail. Do not enter your mailbox login password or an SMS verification code.",
                "粘贴从网易邮箱复制的授权码，不是邮箱登录密码，也不是短信验证码。", "NetEaseメールからコピーした認証コードを貼り付けてください。メールのログインパスワードやSMSの確認コードは使えません。",
              )
          : text(
              "Use the password generated for email apps. This is not a one-time verification code.",
              "使用为邮件应用生成的密码，不是一次性验证码。", "メールアプリ用に生成したパスワードを使ってください。ワンタイム確認コードは使えません。",
            ),
  };
}
export function mailAvailabilityMessage(
  status: MailProviderAvailability | undefined,
  language: string | boolean,
) {
  if (language === "ja") {
    if (!status) return "接続方法を確認中…";
    if (status.available) return "";
    return status.reason === "disabled"
      ? "この接続方法はAlbarqueで有効になっていません。"
      : "このメールサービスの安全なログインは未設定です。Albarqueの運営側で設定が必要です。メールボックスの設定を変更する必要はありません。";
  }
  const zh = language === "zh-CN" || language === true;
  if (!status)
    return zh ? "正在检查连接方式…" : "Checking connection availability…";
  if (status.available) return "";
  return status.reason === "disabled"
    ? zh
      ? "Albarque 尚未启用此邮箱连接方式。"
      : "This email connection is not enabled in Albarque."
    : zh
      ? "Albarque 尚未配置此服务商的安全登录。需要由 Albarque 运营方完成设置，您无需更改邮箱设置。"
      : "Albarque has not configured secure sign-in for this provider. The Albarque operator needs to finish setup; you do not need to change your mailbox settings.";
}
/** `language` is a locale ("en", "ja", "zh-CN") or, for older callers, true for Simplified Chinese. */
export function mailOAuthMessage(outcome: string, language: string | boolean) {
  const messages: Record<string, [string, string, string]> = {
    connected: [
      "Email account connected. Its sync status is shown below.",
      "邮箱已连接，同步状态见下方。",
      "メールアカウントを接続しました。同期の状況は下に表示されます。",
    ],
    configuration_required: [
      "Albarque could not authenticate its sign-in application. Its operator needs to check the provider client ID and secret; changing your mailbox password will not fix this.",
      "Albarque 无法验证登录应用。运营方需要检查服务商应用 ID 和密钥，更改邮箱密码无法解决此问题。",
      "Albarqueのログイン用アプリを認証できませんでした。運営側でメールサービスのクライアントIDとシークレットを確認する必要があります。メールのパスワードを変更しても解決しません。",
    ],
    setup_required: [
      "This connection is unavailable in Albarque. Its operator needs to check provider setup and availability.",
      "Albarque 中此连接暂不可用，运营方需要检查服务商设置和启用状态。",
      "この接続方法はAlbarqueで現在利用できません。運営側でメールサービスの設定と有効化の状況を確認する必要があります。",
    ],
    disabled: [
      "This email connection is not enabled in Albarque.",
      "Albarque 尚未启用此邮箱连接方式。",
      "この接続方法はAlbarqueで有効になっていません。",
    ],
    cancelled: [
      "Sign-in was cancelled or permission was declined. You can try again.",
      "登录已取消或未授予权限，您可以重试。",
      "ログインがキャンセルされたか、アクセスが許可されませんでした。もう一度お試しください。",
    ],
    admin_consent_required: [
      "Your work or school organization requires an administrator to approve Albarque's mailbox access.",
      "您的工作或学校组织要求管理员批准 Albarque 访问邮箱。",
      "お使いの職場または学校の組織では、Albarqueのメールボックスへのアクセスを管理者が承認する必要があります。",
    ],
    session_expired: [
      "This sign-in attempt expired or was replaced. Start again and finish within 10 minutes in the same browser.",
      "此次登录已过期或被新的登录替换。请在同一浏览器重新开始，并在 10 分钟内完成。",
      "このログインは期限切れか、新しいログインに置き換えられました。同じブラウザでもう一度始め、10分以内に完了してください。",
    ],
    authorization_failed: [
      "The provider sign-in could not be completed. Start a new connection attempt. If it fails again, ask Albarque support to check the sign-in configuration.",
      "无法完成服务商登录。请重新连接；如再次失败，请联系 Albarque 支持检查登录配置。",
      "メールサービスへのログインを完了できませんでした。もう一度接続してください。再び失敗する場合は、Albarqueのサポートにログイン設定の確認を依頼してください。",
    ],
    offline_access_required: [
      "The provider did not grant access between sessions. Reconnect and approve continued mailbox access.",
      "服务商未授予持续访问权限。请重新连接并批准持续访问邮箱。",
      "メールサービスが継続的なアクセスを許可しませんでした。再接続して、メールボックスへの継続的なアクセスを承認してください。",
    ],
    address_required: [
      "Microsoft sign-in succeeded. Enter your Outlook email address below to finish connecting.",
      "Microsoft 登录成功。请在下方输入 Outlook 邮箱地址以完成连接。",
      "Microsoftへのログインは完了しました。接続を完了するには、下にOutlookのメールアドレスを入力してください。",
    ],
    identity_failed: [
      "Sign-in succeeded, but Albarque could not retrieve your mailbox email address. Please retry; if this continues, contact Albarque support.",
      "登录成功，但 Albarque 未能获取您的邮箱地址。请重试；如问题持续，请联系 Albarque 支持。",
      "ログインは完了しましたが、Albarqueはメールボックスのアドレスを取得できませんでした。もう一度お試しください。解決しない場合は、Albarqueのサポートにお問い合わせください。",
    ],
    account_save_failed: [
      "Sign-in succeeded, but Albarque could not save the connection. Retry shortly; when reconnecting, choose the same mailbox.",
      "登录成功，但 Albarque 未能保存连接。请稍后重试；重新连接时请选择同一邮箱。",
      "ログインは完了しましたが、Albarqueは接続を保存できませんでした。しばらくしてからもう一度お試しください。再接続するときは同じメールボックスを選んでください。",
    ],
    error: [
      "Could not connect this email account. Check authorization and retry.",
      "无法连接邮箱，请检查授权后重试。",
      "このメールアカウントを接続できませんでした。アクセスの許可を確認して、もう一度お試しください。",
    ],
  };
  const index = language === "ja" ? 2 : language === true || language === "zh-CN" ? 1 : 0;
  return (messages[outcome] ?? messages.error)[index];
}
