/* Copyright(c) 2020 Philip Mulcahy. */


export interface IProgressIndicator {
    update_progress: (fraction: number) => void;
}


// Emplace progress bar
// Returns:
//   function that permits caller to set the fraction complete
//   (float between 0 and 1)
export function addProgressBar(
    parent_element: HTMLElement
): IProgressIndicator {
    // remove any existing progress bar
    const elem = parent_element.querySelector('[class="azad_progress_bar"]');
    if ( elem !== null ) {
        console.log('removing existing progress indicator');
        elem.parentNode!.removeChild(elem);
    }

    console.log('Adding progress indicator');

    const a = parent_element.ownerDocument.createElement('div');
    a.setAttribute('class', 'azad_progress_bar');
    a.setAttribute('title', 'Report progress');
    a.setAttribute('role', 'progressbar');
    a.setAttribute('aria-label', 'Report progress');
    a.setAttribute('aria-valuemin', '0');
    a.setAttribute('aria-valuemax', '100');
    a.setAttribute('aria-valuenow', '0');
    parent_element.insertBefore(
        a,
        document.body.firstChild
    );

    const b = parent_element.ownerDocument.createElement('div');
    b.setAttribute('class', 'azad_progress_worm');
    b.setAttribute('style', 'width:0px');
    a.insertBefore(
        b,
        a.firstChild
    );

    const set_fraction_done = function(fraction: number) {
        const percent_string = '' + Math.trunc(fraction * 100 + 0.005) + '%';
        b.setAttribute('style', 'width:' + (fraction * 100).toFixed(1) + '%');
        b.setAttribute('title', percent_string);
        a.setAttribute('aria-valuenow', String(Math.trunc(fraction * 100)));
        a.setAttribute('title', 'Report progress: ' + percent_string);
    };

    return {
        update_progress: set_fraction_done
    };
}

