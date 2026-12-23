function e(e){return e.map(e=>e.map(e=>/[",\r\n]/.test(e)?`"${e.replaceAll(`"`,`""`)}"`:e).join(`,`)).join(`\r
`)}export{e as t};