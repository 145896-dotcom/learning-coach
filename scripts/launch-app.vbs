Option Explicit
' Learning Coach - Silent Portable Launcher (space/CJK-safe, auto-port aware, error-logged)
Dim fso, shell, scriptDir, rootDir, portableNode, nodeCmd, serverScript, port, baseUrl, http, i, targetUrl, openDeploy, isUp, dataDir, errLog, errPreview

Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
rootDir = fso.GetParentFolderName(scriptDir)
portableNode = fso.BuildPath(rootDir, "runtime\node\node.exe")
serverScript = fso.BuildPath(rootDir, "src\server.mjs")
dataDir = fso.BuildPath(rootDir, "data")
errLog = fso.BuildPath(dataDir, "server.err.log")

If Not fso.FolderExists(dataDir) Then
  On Error Resume Next
  fso.CreateFolder dataDir
  On Error GoTo 0
End If

If fso.FileExists(portableNode) Then
  nodeCmd = """" & portableNode & """"
Else
  nodeCmd = "node"
End If

Function ReadPortFromEnv(dirPath)
  Dim envPath, ts, line, eqPos, k, v
  ReadPortFromEnv = "5178"
  envPath = fso.BuildPath(dirPath, ".env")
  If Not fso.FileExists(envPath) Then Exit Function
  On Error Resume Next
  Set ts = fso.OpenTextFile(envPath, 1, False)
  Do Until ts.AtEndOfStream
    line = Trim(ts.ReadLine)
    If Len(line) > 0 And Left(line, 1) <> "#" Then
      eqPos = InStr(line, "=")
      If eqPos > 1 Then
        k = Trim(Left(line, eqPos - 1))
        v = Trim(Mid(line, eqPos + 1))
        If k = "PORT" And IsNumeric(v) Then
          ReadPortFromEnv = v
          Exit Do
        End If
      End If
    End If
  Loop
  ts.Close
  On Error GoTo 0
End Function

Function ReadRuntimePort(dirPath, fallbackPort)
  Dim pFile, ts, v
  ReadRuntimePort = fallbackPort
  pFile = fso.BuildPath(dirPath, "data\runtime-port.txt")
  If Not fso.FileExists(pFile) Then Exit Function
  On Error Resume Next
  Set ts = fso.OpenTextFile(pFile, 1, False)
  v = Trim(ts.ReadLine)
  ts.Close
  If IsNumeric(v) And Len(v) >= 2 Then ReadRuntimePort = v
  On Error GoTo 0
End Function

Function IsServerUp(checkPort)
  On Error Resume Next
  Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
  http.setProxy 1
  http.setTimeouts 600, 600, 600, 600
  http.Open "GET", "http://127.0.0.1:" & checkPort & "/healthz", False
  http.Send
  If Err.Number = 0 And http.Status = 200 And InStr(1, http.responseText, "publicDemo", 1) > 0 Then
    IsServerUp = True
  Else
    IsServerUp = False
  End If
  Err.Clear
  On Error GoTo 0
End Function

Function ReadErrorTail(path)
  Dim ts, content
  ReadErrorTail = ""
  If Not fso.FileExists(path) Then Exit Function
  On Error Resume Next
  Set ts = fso.OpenTextFile(path, 1, False)
  content = Trim(ts.ReadAll)
  ts.Close
  If Len(content) > 400 Then content = Right(content, 400)
  ReadErrorTail = content
  On Error GoTo 0
End Function

openDeploy = False
If WScript.Arguments.Count > 0 Then
  If LCase(WScript.Arguments(0)) = "--deploy" Then openDeploy = True
End If

port = ReadRuntimePort(rootDir, ReadPortFromEnv(rootDir))
isUp = IsServerUp(port)

If Not isUp Then
  port = ReadPortFromEnv(rootDir)
  isUp = IsServerUp(port)
End If

If Not isUp Then
  On Error Resume Next
  If fso.FileExists(fso.BuildPath(dataDir, "runtime-port.txt")) Then
    fso.DeleteFile fso.BuildPath(dataDir, "runtime-port.txt"), True
  End If
  On Error GoTo 0
  shell.CurrentDirectory = rootDir
  shell.Environment("PROCESS")("NODE_USE_ENV_PROXY") = "1"
  If openDeploy Then
    shell.Environment("PROCESS")("HOST") = "0.0.0.0"
  Else
    shell.Environment("PROCESS")("HOST") = "127.0.0.1"
  End If
  shell.Run "cmd.exe /c """ & nodeCmd & " """ & serverScript & """ 1>>""" & fso.BuildPath(dataDir, "server.log") & """ 2>>""" & errLog & """""", 0, False
  For i = 1 To 50
    WScript.Sleep 300
    port = ReadRuntimePort(rootDir, port)
    If IsServerUp(port) Then
      isUp = True
      Exit For
    End If
  Next
End If

If Not isUp Then
  errPreview = ReadErrorTail(errLog)
  If Len(errPreview) > 0 Then
    MsgBox "Learning Coach failed to start. Please run the root one-click deploy script again." & vbCrLf & vbCrLf & "Error log (data\server.err.log):" & vbCrLf & errPreview, 16, "Learning Coach"
  Else
    MsgBox "Learning Coach did not respond within 15s (Node.js missing or port blocked)." & vbCrLf & "Please open the project folder and double-click the one-click deploy script.", 16, "Learning Coach"
  End If
  WScript.Quit 1
End If

baseUrl = "http://127.0.0.1:" & port
If openDeploy Then
  targetUrl = baseUrl & "/?deploy=1"
Else
  targetUrl = baseUrl & "/"
End If
shell.Run targetUrl, 1, False
