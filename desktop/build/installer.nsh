!include nsDialogs.nsh

!macro AlbarqueDataCopy title checkbox scope kept failed
  StrCpy $R0 "${title}"
  StrCpy $R1 "${checkbox}"
  StrCpy $R2 "${scope}"
  StrCpy $R3 "${kept}"
  StrCpy $R4 "${failed}"
!macroend

!macro customUnWelcomePage
  !insertmacro MUI_UNPAGE_WELCOME
  UninstPage custom un.albarqueDataPage un.albarqueDataPageLeave
!macroend

!ifdef BUILD_UNINSTALLER
Var AlbarqueDataCheckbox
Var AlbarqueDeleteData
Var AlbarqueDataAccount
Var AlbarqueDataAppData

Function un.albarqueDataCopy
  ${If} $LANGUAGE == 1041
    !insertmacro AlbarqueDataCopy \
      "Albarqueのデータ" \
      "このデバイスからAlbarqueのデータを削除する" \
      "チェックを入れると、Windowsユーザー（$AlbarqueDataAccount）のローカルメール、添付ファイル、下書き、ノート、その他のワークスペースデータ、保存済みの認証情報、設定、キャッシュが完全に削除されます。このユーザーの別のAlbarqueプロファイルも削除されます。" \
      "サービス提供元のメールとカレンダー、ホスト型アカウント、Albarqueの外に保存したファイルは残ります。再インストールに備えてローカルデータを残すには、チェックを入れずに進んでください。" \
      "Albarqueのローカルデータを削除しきれませんでした。一部のファイルが残っている可能性があります。すべてのAlbarqueを閉じて、もう一度お試しください。"
  ${ElseIf} $LANGUAGE == 2052
    !insertmacro AlbarqueDataCopy \
      "Albarque 数据" \
      "从此设备删除 Albarque 数据" \
      "勾选后将永久删除Windows 用户（$AlbarqueDataAccount）的本地邮件、附件、草稿、笔记、其他工作区数据、已保存的凭据、设置和缓存。该用户的其他 Albarque 配置也会删除。" \
      "服务商保存的邮件和日历、托管账户，以及保存在 Albarque 之外的文件均会保留。若要保留本地数据供日后重新安装使用，请保持未勾选状态。" \
      "Albarque 未能删完本地数据，部分文件可能仍然存在。请关闭所有 Albarque 实例后重试。"
  ${Else}
    !insertmacro AlbarqueDataCopy \
      "Albarque data" \
      "Delete Albarque data from this device" \
      "Checking this box permanently deletes Albarque data for Windows user $AlbarqueDataAccount, including local mail, attachments, drafts, notes, other workspace data, saved credentials, settings and caches. It also deletes any separate Albarque profiles for this user." \
      "Mail and calendars at your providers, hosted accounts, and files saved outside Albarque are kept. Leave the box unchecked to keep your local data for a future reinstall." \
      "Albarque could not finish deleting its local data. Some files may remain. Close all copies of Albarque and try again."
  ${EndIf}
FunctionEnd

Function un.albarqueDataPage
  ${If} ${isUpdated}
    Abort
  ${EndIf}
  StrCpy $AlbarqueDeleteData ${BST_UNCHECKED}
  UserInfo::GetName
  Pop $AlbarqueDataAccount
  ReadEnvStr $AlbarqueDataAppData "APPDATA"
  Call un.albarqueDataCopy
  !insertmacro MUI_HEADER_TEXT "$R0" "$R1"
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}

  ${NSD_CreateCheckbox} 0 0 100% 14u "$R1"
  Pop $AlbarqueDataCheckbox
  ${NSD_SetState} $AlbarqueDataCheckbox ${BST_UNCHECKED}
  ${NSD_CreateLabel} 0 22u 100% 45u "$R2"
  Pop $0
  ${NSD_CreateLabel} 0 72u 100% 50u "$R3"
  Pop $0
  nsDialogs::Show
FunctionEnd

Function un.albarqueDataPageLeave
  ${NSD_GetState} $AlbarqueDataCheckbox $AlbarqueDeleteData
FunctionEnd
!endif

!macro customUnInstall
  ${IfNot} ${Silent}
  ${AndIfNot} ${isUpdated}
  ${AndIf} $AlbarqueDeleteData == ${BST_CHECKED}
    Call un.albarqueDataCopy
    DetailPrint "$R1"
    ReadEnvStr $0 "APPDATA"
    ${If} $0 == ""
    ${OrIf} $0 != $AlbarqueDataAppData
      MessageBox MB_OK|MB_ICONEXCLAMATION "$R4"
      SetErrorLevel 1
      Abort
    ${EndIf}
    ClearErrors
    ExecWait '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --uninstall-albarque-data' $0
    ${If} ${Errors}
    ${OrIf} $0 != 0
      MessageBox MB_OK|MB_ICONEXCLAMATION "$R4"
      SetErrorLevel 1
      Abort
    ${EndIf}
  ${EndIf}
!macroend
