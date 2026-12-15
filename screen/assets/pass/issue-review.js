(() => {
    "use strict"
    const form = document.getElementById("Smithy_createIssue_appReport")
    if (!form) return
    const get = id => form.querySelector("#report-" + id)
    const field = form.elements.namedItem("body")
    const send = form.querySelector("button:not([type])")
    const entry = get("entry"), review = get("review"), note = get("status")
    const paste = get("paste")
    function render() {
        let data
        try { data = JSON.parse(field.value) } catch {}
        const valid = data?.format === "smithy.issue.v1" && data.confidential === true &&
            typeof data.title === "string" && data.title.trim() && data.title.length <= 200 &&
            typeof data.body === "string" && data.body.trim() && data.body.length <= 4000 &&
            /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(data.operationId) &&
            (!data.trace || (typeof data.trace === "string" && data.trace.split(",").length <= 20 &&
             data.trace.split(",").every(code => /^(A(0[1-9]|1[0-6])|E0[1-4])\.\d{1,5}$/.test(code) && Number(code.split(".")[1]) <= 60000)))
        send.disabled = !valid
        review.hidden = !valid
        entry.hidden = !!valid
        get("title").textContent = valid ? data.title : ""
        get("text").textContent = valid ? data.body : ""
        get("events").hidden = !valid || !data.trace
        get("codes").textContent = valid && data.trace ? data.trace.split(",").map(v => v.replace(".", " · ")+" ms").join("\n") : ""
        note.textContent = valid ? "Ready to review. Nothing sent yet." : field.value ?
            "That isn’t a complete report. Copy it again from the app." : ""
        if (!valid) field.value = ""
    }
    paste.hidden = !navigator.clipboard?.readText
    paste.addEventListener("click", async () => {
        try {
            const value = await navigator.clipboard.readText()
            if (!entry.hidden) { field.value = value; render() }
        } catch {
            note.textContent = "Press and hold the box, then choose Paste."
            field.focus()
        }
    })
    field.addEventListener("input", render)
    get("clear").addEventListener("click", () => {
        field.value = ""
        render()
        field.focus()
    })
    field.autocomplete = "off"
    field.spellcheck = false
    field.placeholder = "Press and hold to paste"
    render()
})()
