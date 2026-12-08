export function localDate(value = new Date()) {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
}
export function dateLabel(value: string) {
  const date = new Date(`${value}T12:00:00`);
  return date.toLocaleDateString("zh-CN", { month: "long", day: "numeric", weekday: "short" });
}
export function message(error: unknown) {
  if (!(error instanceof Error)) return "操作失败，请重试。";
  const translations: Record<string, string> = {
    "Incorrect viewing password": "查看密码不正确，请重试。",
    "Too many attempts. Try again in 10 minutes.": "尝试次数过多，请在 10 分钟后重试。",
    "Please try again shortly": "请求较多，请稍后重试。",
    "Another upload is in progress. Please retry shortly.": "另一个附件正在上传，请稍后重试。",
    "Choose a valid JPEG, PNG, WebP, MP3, WAV, Ogg, M4A, MP4, MOV or WebM file": "无法识别这个文件，请选择有效的图片、语音或视频文件。",
    "Choose an image, audio or video file": "请选择图片、语音或视频文件。",
    "File must be at most 100 MB": "文件最大为 100 MB，请选择较小的文件。",
    "Image must be at most 20 MB": "图片最大为 20 MB，请选择较小的图片。",
    "Audio must be at most 30 MB; video at most 100 MB": "语音最大为 30 MB，视频最大为 100 MB，请选择较小的文件。",
    "Remove all active diary entries before deleting this notebook": "这本日记仍有未删除的记录，请检查其他日期或搜索条件。",
    "Remove all entries, including trash, before deleting this notebook": "这本日记仍有记录，暂时不能删除。你可以将它归档。",
  };
  return translations[error.message] ?? error.message;
}
