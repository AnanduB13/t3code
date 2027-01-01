/** `namespace.tool` as provider adapters name an image the model draws itself. */
const IMAGE_GENERATION_TOOL_NAME = "image_gen.imagegen";

interface ToolItem {
  readonly type: string;
  readonly toolName?: string | null | undefined;
}

/** A turn item that draws one image. Its `output.savedPath` names the file once it completes. */
export function isImageGenerationItem(item: ToolItem): boolean {
  return item.type === "dynamic_tool" && item.toolName === IMAGE_GENERATION_TOOL_NAME;
}

/** Whether any of a thread's items is still drawing an image. */
export function isGeneratingImage(
  items: ReadonlyArray<ToolItem & { readonly status: string }>,
): boolean {
  return items.some(
    (item) =>
      isImageGenerationItem(item) &&
      (item.status === "pending" || item.status === "running" || item.status === "waiting"),
  );
}
