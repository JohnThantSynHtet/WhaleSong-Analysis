function filterRecordings(names, text) {
  const search = text.trim().toLowerCase();
  return names.filter(function (name) {
    return name.toLowerCase().includes(search);
  });
}

const searchBox = document.getElementById("searchBox");

if (searchBox) {
  searchBox.addEventListener("input", applySearch);
}

function applySearch() {
  if (!searchBox) return;
  const items = document.querySelectorAll("#fileList li");
  items.forEach(function (item) {
    item.hidden = filterRecordings([item.textContent], searchBox.value).length === 0;
  });
}

// the list is rebuilt after a click, so filter it again
if (typeof renderFileList === "function") {
  const renderFileListBeforeSearch = renderFileList;
  renderFileList = function () {
    renderFileListBeforeSearch();
    applySearch();
  };
}
