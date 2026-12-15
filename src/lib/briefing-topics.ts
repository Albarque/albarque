export function meaningfulBriefingAction(value?: string) {
  return value && !/^(?:no action|none\b|nothing to do|无需|不需要|暂无行动)/i.test(value.trim()) ? value : undefined;
}
