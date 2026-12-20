import { discoverAddressGroups, isUnsupportedCountry, readAddress, writePostcode } from '../adapters/forms.js';
import type { AddressField, AddressGroup } from '../adapters/forms.js';
import { FormSession } from '../application/form-session.js';
import type { FormResult } from '../application/form-session.js';
import type { Address, AddressCandidate, LookupResult } from '../core/address.js';
import { normalizePostcode } from '../core/address-policy.js';

interface Binding { group: AddressGroup; session: FormSession; ui: HTMLElement; manual: boolean; timer?: ReturnType<typeof setTimeout>; automaticRequest?: symbol }
// Yield to host timers even when every UI insertion triggers another rerender.
const scanDelay = 25;
const buttonStyle = 'margin:4px 8px 4px 0;padding:5px 9px;border:1px solid #577898;border-radius:5px;background-color:#fff;color:#153a61;font:inherit;cursor:pointer';
// An empty status keeps its box hidden so no bare frame shows before or between lookups.
function clearStatus(ui: HTMLElement): void {
  ui.replaceChildren();
  ui.style.display = 'none';
}
const labels: Record<string, string> = {
  confirmed: 'Индекс заполнен', not_found: 'Индекс для этого дома не найден', incomplete: 'Укажите город, улицу и дом',
  unsupported: 'Сейчас поддерживается Россия', preserved: 'Сохранён ваш индекс', ambiguous: 'Уточните адрес и выберите результат',
  missing_key: 'Добавьте ключи выбранного источника в настройках', unauthorized: 'Источник отклонил ключ. Проверьте настройки',
  balance: 'DaData: проверьте баланс и подтверждение почты в личном кабинете', quota: 'Источник ограничил запросы. Повторите позже',
  timeout: 'Источник не ответил вовремя', offline: 'Нет связи с выбранным источником', invalid_response: 'Ответ источника не распознан',
  http: 'Ошибка HTTP источника', service: 'Нет связи со службой PostField. Обновите страницу', storage: 'Не удалось прочитать сохранённый ключ',
};

export class PageController {
  private readonly bindings = new Map<AddressField, Binding>();
  private readonly observer: MutationObserver;
  private automatic = false;
  private writing = false;
  private stopped = false;
  private scanTimer?: ReturnType<typeof setTimeout>;

  constructor(private readonly document: Document, private readonly resolve: (address: Address) => Promise<LookupResult>,
    private readonly changeProvider: () => void = () => {}) {
    const Observer = document.defaultView?.MutationObserver ?? MutationObserver;
    this.observer = new Observer(() => this.scheduleScan());
    this.observer.observe(document, { childList: true, subtree: true, attributes: true,
      attributeFilter: ['autocomplete', 'name', 'id', 'disabled', 'readonly', 'value', 'hidden', 'aria-hidden', 'aria-label', 'aria-labelledby', 'style', 'class'] });
    document.addEventListener('input', this.changed, true);
    document.addEventListener('change', this.changed, true);
    this.scan();
  }

  setAutomatic(enabled: boolean): void {
    if (this.stopped) return;
    if (this.automatic === enabled) return;
    this.automatic = enabled;
    if (enabled) {
      this.scan();
      for (const binding of this.bindings.values()) if (!binding.timer) this.schedule(binding);
    } else {
      for (const binding of this.bindings.values()) {
        if (binding.timer) clearTimeout(binding.timer);
        delete binding.timer;
        if (binding.automaticRequest) binding.session.cancelLookup();
        delete binding.automaticRequest;
      }
    }
  }

  private changed = (event: Event): void => {
    if (this.writing || this.stopped) return;
    const target = event.composedPath()[0];
    for (const binding of this.bindings.values()) {
      if (target === binding.group.postcode) {
        binding.session.manualPostcodeChanged();
        clearStatus(binding.ui);
      } else if (Object.values(binding.group.fields).includes(target as AddressField) && binding.session.addressChanged()) {
        clearStatus(binding.ui);
        if (this.automatic) this.schedule(binding);
      }
    }
  };

  private scheduleScan(): void {
    if (this.stopped || this.scanTimer !== undefined) return;
    this.scanTimer = setTimeout(() => {
      delete this.scanTimer;
      this.scan();
    }, scanDelay);
  }

  private scan(): void {
    if (this.stopped) return;
    const groups = discoverAddressGroups(this.document);
    const discovered = new Map(groups.map((group) => [group.postcode, group]));
    for (const [field, binding] of this.bindings) {
      if (field.isConnected && (binding.manual
        ? Object.values(binding.group.fields).every((input) => input.isConnected) : discovered.has(field))) continue;
      if (binding.timer) clearTimeout(binding.timer);
      binding.session.manualPostcodeChanged();
      binding.ui.remove();
      this.bindings.delete(field);
    }
    for (const group of groups) {
      const existing = this.bindings.get(group.postcode);
      if (existing) {
        if (!existing.manual) {
          const changed = Object.keys({ ...existing.group.fields, ...group.fields })
            .some((key) => existing.group.fields[key as keyof typeof group.fields] !== group.fields[key as keyof typeof group.fields]);
          existing.group = group;
          if (changed) {
            if (existing.timer) clearTimeout(existing.timer);
            existing.session.addressChanged();
            clearStatus(existing.ui);
            if (this.automatic) this.schedule(existing);
          }
        }
        continue;
      }
      this.bind(group, false);
    }
    // Manual groups need not be discoverable. Restore the same UI/session so choices survive.
    for (const binding of this.bindings.values()) {
      if (!binding.ui.isConnected) {
        this.placeStatus(binding.group, binding.ui);
      }
    }
    // Drop observer registrations on detached shadow roots along with obsolete bindings.
    // Synchronous input/change handlers can mutate the host after the groups snapshot.
    // Preserve those records (and our own writes) as a coalesced follow-up pass.
    if (this.observer.takeRecords().length) this.scheduleScan();
    this.observer.disconnect();
    this.observer.observe(this.document, { childList: true, subtree: true, attributes: true,
      attributeFilter: ['autocomplete', 'name', 'id', 'disabled', 'readonly', 'value', 'hidden', 'aria-hidden', 'aria-label', 'aria-labelledby', 'style', 'class'] });
    for (const binding of this.bindings.values()) this.observeRoot(binding.group);
  }

  assign(group: AddressGroup): void {
    if (this.stopped) return;
    const existing = this.bindings.get(group.postcode);
    if (existing) { existing.session.manualPostcodeChanged(); existing.group = group; existing.manual = true; }
    else this.bind(group, true);
  }

  private observeRoot(group: AddressGroup): void {
    const root = group.postcode.getRootNode();
    if (root !== this.document && group.postcode.isConnected) this.observer.observe(root, { childList: true, subtree: true });
  }

  private bind(group: AddressGroup, manual: boolean): void {
      const ui = this.document.createElement('div');
      ui.dataset.postfieldUi = 'true';
      ui.setAttribute('role', 'status');
      ui.setAttribute('aria-live', 'polite');
      ui.style.cssText = 'display:none;position:static;clear:both;flex:0 0 auto;grid-column:1 / -1;width:100%;box-sizing:border-box;font:13px/1.4 system-ui,sans-serif;color:#153a61;background-color:#f4f8fc;border:1px solid #577898;border-radius:6px;padding:6px 8px;margin:4px 0;max-width:460px;max-height:180px;overflow:auto;white-space:normal';
      this.placeStatus(group, ui);
      const binding: Binding = { group, ui, manual, session: new FormSession(this.resolve, () => readAddress(binding.group),
        () => binding.group.postcode.value, (value) => {
          this.writing = true;
          try { writePostcode(binding.group.postcode, value); } finally { this.writing = false; }
        }) };
      this.bindings.set(group.postcode, binding);
      this.observeRoot(group);
      if (this.automatic) this.schedule(binding);
  }

  private placeStatus(group: AddressGroup, ui: HTMLElement): void {
    const table = group.postcode.closest('table');
    if (table) { table.insertAdjacentElement('afterend', ui); return; }
    let wrapper: Element = group.postcode;
    while (wrapper.parentElement && !wrapper.parentElement.matches('form,fieldset,[role="dialog"],body')
      && wrapper.parentElement.querySelectorAll('input,select,textarea').length === 1) wrapper = wrapper.parentElement;
    const row = wrapper.parentElement;
    const style = row && this.document.defaultView?.getComputedStyle(row);
    if (row && !row.matches('form,fieldset,[role="dialog"],body') && style?.display.includes('flex')
      && (!style.flexDirection || style.flexDirection.startsWith('row'))) wrapper = row;
    wrapper.insertAdjacentElement('afterend', ui);
  }

  private schedule(binding: Binding): void {
    if (binding.timer) clearTimeout(binding.timer);
    binding.timer = setTimeout(() => {
      delete binding.timer;
      if (this.automatic) void this.lookup(binding, true);
    }, 900);
  }

  private async lookup(binding: Binding, automatic = false): Promise<void> {
    const request = automatic ? Symbol() : undefined;
    if (request) binding.automaticRequest = request;
    else delete binding.automaticRequest;
    try {
      const result = await binding.session.lookup();
      if (this.stopped || result.kind === 'stale') return;
      this.render(binding, isUnsupportedCountry(binding.group) ? { kind: 'unsupported' } : result);
    } finally {
      if (binding.automaticRequest === request) delete binding.automaticRequest;
    }
  }

  private render(binding: Binding, result: FormResult): void {
    binding.ui.replaceChildren();
    binding.ui.style.display = 'block';
    const groups = new Map<string, AddressCandidate[]>();
    if (result.kind === 'ambiguous') for (const candidate of result.candidates) {
      const postcode = normalizePostcode(candidate.country, candidate.postcode) ?? candidate.postcode;
      groups.set(postcode, [...groups.get(postcode) ?? [], candidate]);
    }
    // The message gets its own line so the buttons below never run into it.
    const message = this.document.createElement('div');
    message.textContent = result.kind === 'ambiguous' && result.candidates.some((candidate) => candidate.requiresPostcodeConfirmation)
      ? 'Точность индекса не подтверждена. Сверьте индекс перед выбором.'
      : result.kind === 'ambiguous' && groups.size === 1 ? 'Дом не найден точно, но у найденных адресов один индекс. Проверьте и подтвердите'
        : labels[result.kind === 'error' ? result.code : result.kind] ?? '';
    if (result.kind === 'confirmed' && result.candidate.resultType !== 'favorite') {
      message.append(this.document.createTextNode('. Возможна ошибка источника — проверьте индекс перед отправкой.'));
    }
    binding.ui.append(message);
    if (result.kind === 'error' || result.kind === 'not_found' || result.kind === 'ambiguous') {
      const retry = this.document.createElement('button');
      retry.type = 'button'; retry.dataset.postfieldRetry = 'true'; retry.textContent = 'Повторить';
      retry.style.cssText = buttonStyle;
      retry.addEventListener('click', () => { retry.disabled = true; void this.lookup(binding); });
      binding.ui.append(retry);
      const change = this.document.createElement('button');
      change.type = 'button'; change.dataset.postfieldProvider = 'true'; change.textContent = 'Сменить источник';
      change.style.cssText = retry.style.cssText;
      change.addEventListener('click', this.changeProvider);
      binding.ui.append(change);
    }
    if (result.kind !== 'ambiguous') return;
    for (const [postcode, [candidate, ...others]] of groups) {
      if (!candidate) continue;
      const place = (candidate.formatted || `${candidate.city}, ${candidate.street}, ${candidate.house}`).split(',')
        .map((part) => part.trim()).filter((part) => part && normalizePostcode(candidate.country, part) !== postcode).join(', ');
      const button = this.document.createElement('button');
      button.type = 'button';
      button.dataset.postfieldChoice = 'true';
      button.textContent = `${postcode} — ${place}${others.length ? ` и ещё ${others.length}` : ''}`;
      button.style.cssText = `display:block;text-align:left;margin:6px 0;${buttonStyle}`;
      button.addEventListener('click', () => {
        if (binding.session.choose(candidate)) binding.ui.textContent = 'Выбранный индекс заполнен';
      });
      binding.ui.append(button);
    }
  }

  async fill(): Promise<number> {
    this.scan();
    await Promise.all([...this.bindings.values()].map((binding) => {
      if (binding.timer) clearTimeout(binding.timer);
      delete binding.timer;
      return this.lookup(binding);
    }));
    return this.bindings.size;
  }

  stop(): void {
    this.stopped = true;
    if (this.scanTimer !== undefined) clearTimeout(this.scanTimer);
    delete this.scanTimer;
    this.observer.disconnect();
    this.document.removeEventListener('input', this.changed, true);
    this.document.removeEventListener('change', this.changed, true);
    for (const binding of this.bindings.values()) {
      if (binding.timer) clearTimeout(binding.timer);
      binding.session.manualPostcodeChanged();
      binding.ui.remove();
    }
    this.bindings.clear();
  }
}
