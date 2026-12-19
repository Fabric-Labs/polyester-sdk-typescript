/**
 * Fills a template rule's `{name}` placeholders (`StrategyTemplate.rules[].text`) from a settings
 * list, such as a bot's `settings`. A placeholder with no setting of that name is left as is.
 */
export function fillStrategyTemplateRule(
    text: string,
    settings: readonly { name: string; value: string }[],
): string {
    const values = new Map(settings.map((s) => [s.name, s.value]));
    return text.replace(
        /\{([^{}]+)\}/g,
        (placeholder, name: string) => values.get(name) ?? placeholder,
    );
}
