// ---------------------------------------------------------------
// :: Doc Finder
// ----------------------------------------------------------------
//
//  Ajax powered search and replace for the manager.
//
//  Runs inside the evolution-jp 1.3+ manager shell. The shell re-runs this
//  file every time the module is opened (it never fires DOMContentLoaded),
//  so everything lives in one IIFE and the page calls DocFinder.init()
//  after its markup. No library is needed: plain DOM, fetch and the
//  shell's WebFXTabPane.
//
//  Created by Bogdan Günther (http://www.medianotions.de)
//  GNU General Public License (GPL - http://www.gnu.org/copyleft/gpl.html)
//

var DocFinder = (function () {
    "use strict";

    var form = null;
    var request = null; // AbortController of the running search
    var timer = null;
    var time = 0;

    function el(id) {
        return document.getElementById(id);
    }

    function msg(name) {
        return (form && form.getAttribute("data-msg-" + name)) || "";
    }

    function show(id, display) {
        var node = el(id);
        if (node) node.style.display = display;
    }

    function setText(id, text) {
        var node = el(id);
        if (node) node.textContent = text;
    }

    // POST the form (or the given fields) back to the module and get its raw output.
    // X-Evo-Shell / ajax=pane make the core return the module's output alone,
    // without wrapping it in the manager shell. csrf.js adds the X-CSRF-Token header.
    function post(body, signal) {
        var url = form.action + (form.action.indexOf("?") === -1 ? "?" : "&") + "ajax=pane";
        return fetch(url, {
            method: "POST",
            body: body,
            credentials: "same-origin",
            headers: { "X-Requested-With": "XMLHttpRequest", "X-Evo-Shell": "1" },
            signal: signal,
        }).then(function (response) {
            if (response.headers.get("X-Evo-Login") === "required") {
                // the manager session has expired
                window.location.reload();
                throw new Error("login required");
            }
            return response.text().then(function (text) {
                if (!response.ok) throw new Error(text || response.status + " " + response.statusText);
                return text;
            });
        });
    }

    function triggerSubmitButtons() {
        var submit = el("submit");
        if (!submit) return;
        var active = el("searchstring").value !== "";
        submit.classList.toggle("submit_active", active);
        submit.classList.toggle("submit_passive", !active);
    }

    function toggleRegExpLabel() {
        setText("search_field_text", el("regular_expression").checked ? msg("regexp-search") : msg("string-search"));
    }

    function stopTimer() {
        if (timer) clearInterval(timer);
        timer = null;
        time = 0;
    }

    function startTimer() {
        stopTimer();
        show("time_info", "inline");
        setText("time", "0");
        timer = setInterval(function () {
            if (!request || !form.isConnected) {
                // finished, or the user left the page
                if (request && !form.isConnected) request.abort();
                stopTimer();
                return;
            }
            time++;
            setText("time", String(time / 10));
        }, 100);
    }

    // check the replace request before sending it; returns false to abort
    function confirmReplace() {
        var search = el("searchstring").value;
        var notice = "";
        if (el("regular_expression").checked) notice = msg("replace-regexp");
        if (/AND|OR|NOT/.test(search)) notice = msg("replace-operators");
        if (search === "ALL") notice = msg("replace-all");
        if (notice) {
            window.alert(notice);
            return false;
        }
        return window.confirm(
            msg("confirm-replace") + "\n\n“" + search + "” → “" + el("replacestring").value + "”",
        );
    }

    function startSearch(replace) {
        if (el("searchstring").value === "") return;
        if (replace && !confirmReplace()) return;

        if (request) request.abort();
        var controller = new AbortController();
        request = controller;

        el("replace_mode").value = replace ? "1" : "0";
        el("checkform").value = "ajax_get_results";
        el("update_session").value = "1";
        var body = new FormData(form);
        el("checkform").value = "load";
        el("replace_mode").value = "";

        setText("search_string", el("searchstring").value);
        show("results_section", "block");
        show("results_container", "none");
        show("ajax_load_indicator", "block");
        startTimer();

        post(body, controller.signal)
            .then(function (html) {
                if (request !== controller) return;
                showResults(html, replace);
                updateHistory("search");
                if (replace) updateHistory("replace");
            })
            .catch(function (error) {
                if (request !== controller || error.name === "AbortError") return;
                var container = el("results_container");
                container.textContent = error.message;
                container.style.display = "block";
            })
            .then(function () {
                // a newer search may already be running: leave its indicator alone
                if (request !== controller) return;
                request = null;
                show("ajax_load_indicator", "none");
            });
    }

    function showResults(html, replace) {
        var container = el("results_container");
        container.innerHTML = html;
        container.style.display = "block";

        var results = container.querySelector(".df-results");
        var total = results ? parseInt(results.getAttribute("data-total"), 10) || 0 : 0;
        var empty = results && results.getAttribute("data-empty") === "1";

        setText("results_info", String(total));
        show("results_string", empty ? "none" : "inline");
        if (empty) show("time_info", "none");

        var replaced = replace && results && results.getAttribute("data-replaced") === "1";
        setText("replace_string", replaced ? el("replacestring").value : "");
        show("replace_info", replaced ? "inline" : "none");

        var pane = el("tabPaneResults");
        if (pane && typeof WebFXTabPane === "function") new WebFXTabPane(pane);

        if (el("sortable_tables").checked) {
            container.querySelectorAll("table.grid").forEach(makeSortable);
        }

        if (replaced && total > 0 && window.EvoShell && typeof EvoShell.refresh === "function") {
            // replaced page titles and so on: refresh the resource tree
            EvoShell.refresh("tree");
        }
    }

    function updateHistory(type) {
        var body = new FormData();
        body.append("checkform", "ajax_get_" + type + "History");
        body.append("csrf_token", el("csrf_token").value);
        post(body)
            .then(function (html) {
                var box = el(type + "_history_box");
                if (box) box.innerHTML = html;
            })
            .catch(function () {});
    }

    function cancelSearch(event) {
        event.preventDefault();
        if (request) request.abort();
        request = null;
        stopTimer();
        show("ajax_load_indicator", "none");
        var container = el("results_container");
        container.textContent = msg("search-canceled");
        container.style.display = "block";
        setText("results_info", "0");
    }

    // ---- sortable result tables (th.sortable, axis="number|string|date") ----

    function sortKey(cell, type) {
        if (!cell) return "";
        var value = cell.hasAttribute("data-sort") ? cell.getAttribute("data-sort") : cell.textContent.trim();
        if (type === "number" || type === "date") return parseFloat(value) || 0;
        return value;
    }

    function sortBy(table, index, th) {
        var direction = th.getAttribute("aria-sort") === "ascending" ? "descending" : "ascending";
        var type = th.getAttribute("axis") || "string";
        table.querySelectorAll("thead th[aria-sort]").forEach(function (other) {
            other.removeAttribute("aria-sort");
        });
        th.setAttribute("aria-sort", direction);

        var body = table.tBodies[0];
        var rows = Array.prototype.slice.call(body.rows);
        var sign = direction === "ascending" ? 1 : -1;
        rows.sort(function (a, b) {
            var x = sortKey(a.cells[index], type);
            var y = sortKey(b.cells[index], type);
            if (typeof x === "string") return sign * x.localeCompare(y, undefined, { numeric: true });
            return sign * (x - y);
        });
        rows.forEach(function (row) {
            body.appendChild(row);
        });
    }

    function makeSortable(table) {
        if (!table.tHead || !table.tBodies.length) return;
        Array.prototype.forEach.call(table.tHead.rows[0].cells, function (th, index) {
            if (!th.classList.contains("sortable")) return;
            th.tabIndex = 0;
            th.addEventListener("click", function () {
                sortBy(table, index, th);
            });
            th.addEventListener("keydown", function (event) {
                if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    sortBy(table, index, th);
                }
            });
        });
    }

    // ---- setup ----

    function init(formElement) {
        form = formElement;
        if (!form) return;
        request = null;
        stopTimer();

        el("searchstring").addEventListener("input", triggerSubmitButtons);
        triggerSubmitButtons();

        form.addEventListener("submit", function (event) {
            event.preventDefault();
            startSearch(false);
        });
        el("submit_replace").addEventListener("click", function () {
            startSearch(true);
        });
        el("cancel_search").addEventListener("click", cancelSearch);

        el("regular_expression").addEventListener("change", toggleRegExpLabel);
        if (el("regular_expression").checked) toggleRegExpLabel();

        form.addEventListener("change", function (event) {
            var target = event.target;

            // search / replace history: copy the chosen entry into its input
            if (target.matches("select.history")) {
                var input = el(target.getAttribute("data-target"));
                if (input && target.value !== "") input.value = target.value;
                triggerSubmitButtons();
            }

            // "all / none" checkboxes
            var group = target.getAttribute("data-select-all");
            if (group) {
                form.querySelectorAll('input[data-group="' + group + '"]').forEach(function (box) {
                    box.checked = target.checked;
                });
            }
        });

        // help icons: the text is in the title (tooltip); click shows it too
        form.querySelectorAll("img.help").forEach(function (icon) {
            icon.addEventListener("click", function () {
                if (window.EvoDialog && typeof EvoDialog.alert === "function") EvoDialog.alert(icon.alt);
                else window.alert(icon.alt);
            });
        });
    }

    return { init: init };
})();
