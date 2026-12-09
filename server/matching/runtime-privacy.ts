// Official native builds enable optional telemetry by default. Set this before
// importing the runtime so no 1DS uploader/device identifier is initialized.
// https://github.com/microsoft/onnxruntime/blob/main/docs/Privacy.md
process.env.ORT_DISABLE_TELEMETRY = '1'
