; ==============================================================================
; SCRIPT DE INSTALACAO PROFISSIONAL - VORON AGENTE LOCAL (FIREBIRD)
; Compilador recomendado: Inno Setup 6.x (https://jrsoftware.org/isdl.php)
; ==============================================================================

#define MyAppName "Voron - Agente Local"
#define MyAppVersion "3.2.0"
#define MyAppPublisher "Voron Sistemas"
#define MyAppURL "https://voron.com.br"
#define MyAppExeName "VoronTray.exe"
#define MyServiceExeName "Voron-Agent-Service.exe"
#define MyServiceXmlName "Voron-Agent-Service.xml"

[Setup]
; Identificador exclusivo da aplicacao (Nao altere em atualizacoes futuras)
AppId={{8B321F5A-4B6A-4A73-B561-92DCEF200A40}}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
AppUpdatesURL={#MyAppURL}

; Diretorio padrao de instalacao (C:\Voron-Agente evita restricoes de permissao de logs do Windows)
DefaultDirName=C:\Voron-Agente
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes

; Exige privilegios de Administrador para registrar o servico nativo do Windows
PrivilegesRequired=admin
PrivilegesRequiredOverridesAllowed=dialog

; Pasta onde o instalador gerado sera salvo
OutputDir=..\releases
OutputBaseFilename=Setup-Voron-Agente-v{#MyAppVersion}

; Configuracoes de compactacao e aparencia moderna
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
ArchitecturesInstallIn64BitMode=x64compatible
CloseApplications=force

; Informacoes de desinstalacao e icones
SetupIconFile=assets\voron_tray.ico
UninstallDisplayIcon={app}\{#MyAppExeName}
UninstallDisplayName={#MyAppName}

[Languages]
Name: "brazilianportuguese"; MessagesFile: "compiler:Languages\BrazilianPortuguese.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked
Name: "autostart"; Description: "Iniciar monitor da bandeja automaticamente com o Windows"; GroupDescription: "Inicializacao:"; Flags: checkedonce

[Dirs]
; Garante permissoes totais na pasta de logs para o servico rodar sem bloqueios
Name: "{app}\logs"; Permissions: users-modify

[Files]
; 1. Executavel Unificado do Painel e Servico
Source: "{#MyAppExeName}"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#MyServiceExeName}"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#MyServiceXmlName}"; DestDir: "{app}"; Flags: ignoreversion
Source: "winsw.exe"; DestDir: "{app}"; Flags: ignoreversion skipifsourcedoesntexist

; 2. Scripts Utilitarios de Seguranca
Source: "instalar-servico.bat"; DestDir: "{app}"; Flags: ignoreversion
Source: "desinstalar-servico.bat"; DestDir: "{app}"; Flags: ignoreversion

; 3. Codigo Compilado do Agente (Node.js) e Metadados de Versao/Update
Source: "dist\*"; DestDir: "{app}\dist"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "package.json"; DestDir: "{app}"; Flags: ignoreversion
Source: "scripts\update-worker.ps1"; DestDir: "{app}\scripts"; Flags: ignoreversion skipifsourcedoesntexist

; 4. Arquivo de Configuracao Estruturado (voron.config.json)
; IMPORTANTE: Se o cliente ja tiver o arquivo configurado, NUNCA sobrescreve (onlyifdoesntexist)
Source: "voron.config.example.json"; DestDir: "{app}"; DestName: "voron.config.json"; Flags: onlyifdoesntexist uninsneveruninstall
Source: "voron.config.example.json"; DestDir: "{app}"; Flags: ignoreversion

; 5. Binario do Node.js Standalone (opcional se fornecido na pasta)
Source: "node.exe"; DestDir: "{app}"; Flags: ignoreversion skipifsourcedoesntexist

; 6. Icones e Recursos Visuais Oficiais
Source: "assets\*"; DestDir: "{app}\assets"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
; Atalhos no Menu Iniciar
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; Parameters: "--show"; IconFilename: "{app}\{#MyAppExeName}"
Name: "{group}\{cm:UninstallProgram,{#MyAppName}}"; Filename: "{uninstallexe}"

; Atalho Opcional na Area de Trabalho
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; Parameters: "--show"; IconFilename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[Registry]
; Registra a bandeja para inicializar com o Windows silenciosamente (apenas na bandeja)
Root: HKLM; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "VoronAgentTray"; ValueData: """{app}\{#MyAppExeName}"" --tray"; Tasks: autostart; Flags: uninsdeletevalue

[InstallDelete]
; Remove arquivos legados da fase de desenvolvimento ao atualizar
Type: files; Name: "{app}\AI-DB-Agent-Service.exe"
Type: files; Name: "{app}\AI-DB-Agent-Service.xml"

[Run]
; 1. Remove servico legado (se existir) e registra/inicia o servico atual do Windows silenciosamente
Filename: "cmd.exe"; Parameters: "/c sc.exe stop AIDBAgentService >nul 2>&1 & sc.exe delete AIDBAgentService >nul 2>&1"; StatusMsg: "Limpando servico legado..."; Flags: runhidden waituntilterminated
Filename: "{app}\{#MyServiceExeName}"; Parameters: "install"; StatusMsg: "Registrando Servico do Windows..."; Flags: runhidden waituntilterminated
Filename: "{app}\{#MyServiceExeName}"; Parameters: "start"; StatusMsg: "Iniciando Servico do Agente..."; Flags: runhidden waituntilterminated

; 2. Abre a bandeja e painel unificado do agente
Filename: "{app}\{#MyAppExeName}"; Parameters: "--show"; Description: "Abrir o Painel do Voron agora"; Flags: postinstall nowait

[UninstallRun]
; Procedimentos limpos executados automaticamente ao desinstalar pelo Windows
Filename: "taskkill.exe"; Parameters: "/F /IM {#MyAppExeName}"; Flags: runhidden; RunOnceId: "KillTray"
Filename: "taskkill.exe"; Parameters: "/F /IM AgentTray.exe"; Flags: runhidden; RunOnceId: "KillLegacyTray"
Filename: "taskkill.exe"; Parameters: "/F /IM ConfigVoron.exe"; Flags: runhidden; RunOnceId: "KillLegacyConfigVoron"
Filename: "taskkill.exe"; Parameters: "/F /IM ConfigAgente.exe"; Flags: runhidden; RunOnceId: "KillLegacyConfig"
Filename: "{app}\{#MyServiceExeName}"; Parameters: "stop"; Flags: runhidden waituntilterminated; RunOnceId: "StopService"
Filename: "{app}\{#MyServiceExeName}"; Parameters: "uninstall"; Flags: runhidden waituntilterminated; RunOnceId: "UninstallService"
