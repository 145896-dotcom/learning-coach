Option Explicit
' Learning Coach - Silent Background Server Starter (for Windows Startup, space-safe, respects .env & runtime-port)
Dim fso, shell, scriptDir, rootDir, portableNode, nodeCmd, serverScript, port, http, dataDir

Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
rootDir = fso.GetParentFolderName(scriptDir)
portableNode = fso.BuildPath(rootDir, "runtime\node\node.exe")
serverScript = fso.BuildPath(rootDir, "src\server.mjs")
dataDir = fso.BuildPath(rootDir, "data")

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

port = ReadRuntimePort(rootDir, ReadPortFromEnv(rootDir))

On Error Resume Next
Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
http.setProxy 1
http.setTimeouts 500, 500, 500, 500
http.Open "GET", "http://127.0.0.1:" & port & "/healthz", False
http.Send
If Err.Number = 0 And http.Status = 200 And InStr(1, http.responseText, "publicDemo", 1) > 0 Then
  WScript.Quit 0
End If
Err.Clear
On Error GoTo 0

shell.CurrentDirectory = rootDir
shell.Environment("PROCESS")("NODE_USE_ENV_PROXY") = "1"
shell.Environment("PROCESS")("HOST") = "127.0.0.1"
shell.Run "cmd.exe /c """ & nodeCmd & " """ & serverScript & """ 1>>""" & fso.BuildPath(dataDir, "server.log") & """ 2>>""" & fso.BuildPath(dataDir, "server.err.log") & """""", 0, False
