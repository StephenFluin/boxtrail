/* Copyright(c) 2019, 2023 Philip Mulcahy. */

import * as extraction from './extraction';

"use strict";

const EXTENSION_KEY = 'boxtrail_settings';

function getSettings(entries: Record<string, unknown>): Record<string, unknown> {
  const encoded_settings = entries[EXTENSION_KEY] as string | undefined;
  if (encoded_settings === undefined) {
    // Nothing saved yet: every setting is at its default.
    return {};
  }
  try{
    return JSON.parse(encoded_settings) as Record<string, unknown>;
  } catch (ex) {
    console.error(
      'JSON.parse blew up with:' + ex +  ' while parsing: ' +
        encoded_settings
    );
    return {};
  }
}

function getElementsByKey(): Record<string, HTMLElement> {
  console.info('settings.getElementsByKey()');
  const key_to_elem: Record<string, HTMLElement> = {};
  const checkboxes = extraction.findMultipleNodeValues(
    '//table[@id="boxtrail_settings"]//input',
    document.documentElement
  ).map( node => <HTMLElement>node );
  console.log('checkboxes: ', checkboxes);
  checkboxes.forEach( elem => {
    const key = elem.getAttribute('id');
    if (key) {
      key_to_elem[key] = elem;
    } else {
      console.warn('no id attribute found');
    }
  });
  console.info('settings.getElementsByKey() -> ', key_to_elem);
  return key_to_elem;
}

function setChecked(elem: HTMLElement, value: boolean) {
  (elem as HTMLInputElement).checked = value;
}

async function updateCheckboxElements(
  elements: Record<string, HTMLElement>,
  values: Record<string, unknown>
): Promise<void> {
  console.info('settings.updateCheckboxElements(...)');
  for ( const key of Object.keys(elements) ) {
    const value: boolean = (values && key in values) ?
      <boolean>values[key] :
      false;
    const elem = elements[key];
    if (elem) {
      console.info('settings.updateCheckboxElements(...)', key, value);
      setChecked(elem, value);
    }
  }
  return;
}

async function setCheckboxElemClickHandlers(
  key_to_elem: Record<string, HTMLElement>
): Promise<void> {
  console.info('settings.setCheckboxElemClickHandlers() starting');
  for( const key of Object.keys(key_to_elem) ) {
    const elem = key_to_elem[key];
    if (elem) {
      // The browser has already toggled the checkbox by the time this runs.
      elem.addEventListener('change', () => {
        void storeBoolean(key, (elem as HTMLInputElement).checked);
      });
    }
  }
}

export async function registerTableTypeRadioButtons() {
  const SETTINGS_KEY = 'boxtrail_table_type';
  const radio_buttons = Array.from(
    document.getElementsByClassName('boxtrail_table_type'));

  // Make sure that a table type is set.
  let initial_table_type = await getString(SETTINGS_KEY);
  if (
    ![
      'orders',
      'items',
      'shipments',
      'transactions',
    ].includes(initial_table_type)
  ) {
    initial_table_type = 'items';
    await storeString(SETTINGS_KEY, initial_table_type);
  }

  // Set up checked state from settings.
  radio_buttons.forEach(
    (elem: Element) => {
      const id = elem.getAttribute('id');
      console.log('for boxtrail_table_type got', initial_table_type);
      if ('boxtrail_show_' + initial_table_type == id) {
        setChecked(elem as HTMLElement, true);
      }
    }
  );

  async function radio_button_change_handler(evt: Event) {
    try {
      const clicked = evt.target as Element;
      const target_id = clicked.getAttribute('id');
      const table_type = target_id!.replace('boxtrail_show_', '');
      await storeString(SETTINGS_KEY, table_type);
      if (table_type == 'shipments') {
        const show_shipment_info = await getBoolean('show_shipment_info');
        if (!show_shipment_info) {
          // They're asking for the shipments table, so they might be confused
          // if most/all of the shipment related columns are missing.
          const checkbox = document.getElementById('show_shipment_info');
          if (checkbox) {
            setChecked(checkbox, true);
          }
          await storeBoolean('show_shipment_info', true);
        }
      }
    } catch (ex) {
      console.warn('failed during handling table type radio button event', ex);
    }
  }

  radio_buttons.forEach(
    btn => {
      btn.addEventListener('change', radio_button_change_handler);
    }
  );
}

export function initialiseUi(): Promise<void> {
  console.info('settings.initialiseUi() starting');
  return new Promise<void>( function( resolve ) {
    chrome.storage.sync.get(
      EXTENSION_KEY,
      async function(entries) {
        const settings = getSettings(entries);
        const key_to_elem: Record<string, HTMLElement> = getElementsByKey();
        await updateCheckboxElements(key_to_elem, settings);
        setCheckboxElemClickHandlers(key_to_elem);
        resolve();
      }
    );
  });
}

export function storeBoolean(key: string, value: boolean): Promise<void> {
  return store<boolean>(key, value);
}

export function storeString(key: string, value: string): Promise<void> {
  return store<string>(key, value);
}

let storeChain: Promise<void> = Promise.resolve();

function store<T>(key: string, value: T): Promise<void> {
  const next = storeChain
    .catch(() => {})
    .then(
      () =>
        new Promise<void>(function(resolve, reject) {
          chrome.storage.sync.get(
            EXTENSION_KEY,
            function(entries) {
              const settings = getSettings(entries);
              settings[key] = value;
              const stringified_settings = JSON.stringify(settings);
              const updated_entry: Record<string, string> = {};
              updated_entry[EXTENSION_KEY] = stringified_settings;
              chrome.storage.sync.set(
                updated_entry,
                function() {
                  if (chrome.runtime.lastError) {
                    const msg = 'settings (maybe) not written: ' +
                      chrome.runtime.lastError.message;
                    console.warn(msg);
                    reject(msg);
                  } else {
                    console.info('settings written:', updated_entry);
                    resolve();
                  }
                }
              );
            }
          );
        })
    );

  storeChain = next;
  return next;
}

export function getBoolean(key: string): Promise<boolean> {
  return get<boolean>(key);
}

export function getString(key: string): Promise<string> {
  return get<string>(key);
}

export function get<T>(key: string): Promise<T> {
  return new Promise<T>( function( resolve ) {
    chrome.storage.sync.get(
      EXTENSION_KEY,
      function(entries) {
        const settings = getSettings(entries);
        const any_value = settings[key];
        const value = <T>any_value;
        resolve(value);
      }
    );
  });
}

export function startMonitoringSettingsStorage() {
  console.info('settings.startMonitoringSettingsStorage');
  chrome.storage.onChanged.addListener((changes, area) => {
    console.info('settings storage changed: ', area, changes);
  });
}
