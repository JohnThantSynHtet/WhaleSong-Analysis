// Source - https://stackoverflow.com/a/2117523
// Posted by broofa, modified by community. See post 'Timeline' for change history
// Retrieved 2026-12-21, License - CC BY-SA 4.0

function UUID() {
    return "10000000-1000-4000-8000-100000000000".replace(/[018]/g, c =>
        (+c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> +c / 4).toString(16)
    );
}


function isEmpty(variable) {
    return typeof variable !== 'undefined' && variable;
}

class Ripple extends HTMLElement {
    constructor() {
        super();

        this.shadow = this.attachShadow({
            mode: "open"
        });

        this.template = document.getElementById("ui-btn-template").content.cloneNode(true);

        this.shadow.appendChild(this.template);
    }

    connectedCallback() {
        this.parent = this.parentElement;

        if (isEmpty(this.parent)) {
            this.classList.add("ui-ripple");
        }

        this.listenElement();
    }

    get buttonTint() {
        return window.getComputedStyle(this).getPropertyValue('--ripple-tint');
    }

    get rippleFadeDelay() {
        return Number(window.getComputedStyle(this).getPropertyValue('--ripple-duration'));
    }

    get bounds() {
        return this.getBoundingClientRect();
    }

    calcClient(e) {
        this.clientX = e.clientX;
        this.clientY = e.clientY;
    }

    rippleEnter(e) {
        this.getRipplesNotLeave();

        this.calcClient(e);
        this.circle = document.createElement("span");
        this.diameter = Math.max(this.parent.clientWidth, this.parent.clientHeight);
        this.radius = this.diameter / 2;

        this.x = `${this.clientX - this.bounds.left - this.radius}px`;
        this.y = `${this.clientY - this.bounds.top - this.radius}px`;
        this.centerX = `${this.bounds.width / 2}px`;
        this.centerY = `${this.bounds.height / 2}px`;

        if (this.clientX === 0 && this.clientY === 0) {
            this.x = `${this.centerX - this.radius}px`;
            this.y = `${this.centerY - this.radius}px`;
        }

        this.circle.style.width = this.circle.style.height = `${this.diameter}px`;
        this.circle.style.left = this.x;
        this.circle.style.top = this.y;
        this.circle.classList.add("_ripple--enter");

        if (this.buttonTint) {
            this.circle.style.backgroundColor = `rgba(${this.buttonTint},0.25)`;
        }

        this.shadow.appendChild(this.circle);

        e.stopImmediatePropagation();
    }

    getRipplesNotLeave() {
        let ripples = this.shadow.querySelectorAll("._ripple--enter:not(._ripple--leave)");

        ripples.forEach((ripple) => {
            ripple.classList.add("_ripple--leave");
        });
    }

    rippleLeave(e) {
        setTimeout(() => {
            this.getRipplesNotLeave();
            this.removeRipples();
        }, this.rippleFadeDelay);

        e.stopImmediatePropagation();
    }

    removeRipples() {
        let ripples = this.shadow.querySelectorAll("._ripple--leave");

        ripples.forEach((ripple) => {
            ripple.addEventListener("animationend", () => {
                ripple.remove();
            }, { once: true });
        });
    }

    listenElement() {
        this.addEventListener("pointerdown", (e) => {
            this.rippleEnter(e);
        });

        this.addEventListener("pointerup", (e) => {
            this.rippleLeave(e);
        });

        this.addEventListener("pointerleave", (e) => {
            this.rippleLeave(e);
        });

        this.addEventListener("pointercancel", (e) => {
            this.rippleLeave(e);
        });
    }
}

class Button extends HTMLButtonElement {
    constructor(r,g,b) {
        super();

        this.createElement();

        this.style.setProperty('--ripple-tint', `${r} ${g} ${b}`);

        // Create an observer instance linked to the callback function
        const config = { attributes: true, childList: true, subtree: true };
        const observer = new MutationObserver(this.addRippleEffect.bind(this));

        // Start observing the target node for configured mutations
        observer.observe(this, config);
    }

    callback(mutationList, observer) {
        console.log(mutationList, observer);
        this.addRippleEffect();
    }

    addRippleEffect() {
        if (this.querySelector("ui-ripple") !== null) {
            console.log(this.querySelector("ui-ripple"))
            return;
        }

        this.ripple = document.createElement("ui-ripple");
        this.appendChild(this.ripple);
    }

    createElement() {
        this.classList.add("ui-btn");
        this.addRippleEffect();
    }
}

window.customElements.define('ui-ripple', Ripple);
window.customElements.define('ui-btn', Button, {
    extends: "button"
});

const dropdownEls = document.querySelectorAll(".dropdown");

const handleDropdown = (el) => {
    const dropdownElement = el;
    const dropdownContent = el.querySelector(".dropdown-content");
    const dropdownBtn = el.querySelector(".dropdown-toggle"); // lol i just noticed this soudns like "the queryselector" in spanish

    let focusedEl;

    const openDropdownContent = (e) => {
        dropdownContent.classList.add("dropdown-content--show");
    };

    const closeDropdownContent = (e) => {
        dropdownContent.classList.remove("dropdown-content--show");
    };

    const toggleDropdownContent = (e) => {
        dropdownContent.classList.toggle("dropdown-content--show");
    };

    const handleMouseOver = (e) => {
        openDropdownContent(e);
    }

    const handleMouseOut = (e) => {
        setTimeout(() => {
            if (!dropdownElement.contains(focusedEl)) {
                closeDropdownContent();
            }
        }, 200);
    };

    document.addEventListener("mousemove", (e) => {
        focusedEl = e.target;
    });

    dropdownBtn.addEventListener("click", toggleDropdownContent);
    dropdownBtn.addEventListener("mouseover", handleMouseOver);
    dropdownBtn.addEventListener("mouseout", handleMouseOut);
    dropdownContent.addEventListener("mouseout", handleMouseOut);
};

dropdownEls.forEach(dropdownEl => handleDropdown(dropdownEl));

const handlePopover = (popoverBtn) => {
    console.log(popoverBtn);

    let popoverContainer = null;

    function openPopover(e) {

        let rectBoundingRect = popoverBtn.getBoundingClientRect();

        console.log("popoverOpen");
        popoverContainer = document.createElement("div");
        popoverContainer.classList.add("popover");
        popoverContainer.style.left = `${rectBoundingRect.left + window.scrollX + rectBoundingRect.width + 15}px`;
        popoverContainer.style.top = `${rectBoundingRect.top + window.scrollY}px`;

        let popoverTemplate = document.getElementById(popoverBtn.dataset.contentId);
        let popoverTitle = popoverBtn.dataset.title;

        console.log(document.body);

        let popoverArrow = document.createElement("div");

        popoverArrow.classList.add("popover-arrow");

        let popoverHeader = document.createElement("div");

        popoverHeader.classList.add("popover-header");

        popoverHeader.textContent = popoverTitle;

        let popoverBody = document.createElement("div");

        popoverBody.classList.add("popover-body");

        let clone = popoverTemplate.content.cloneNode(true);

        popoverBody.appendChild(clone);

        console.log(popoverBody)

        popoverContainer.appendChild(popoverArrow);
        popoverContainer.appendChild(popoverHeader);
        popoverContainer.appendChild(popoverBody);

        document.body.appendChild(popoverContainer);
    }

    function closePopover() {
        popoverContainer.remove();
        popoverContainer = null;
    }

    function togglePopover(e) {
        e.stopImmediatePropagation();
        if (popoverContainer) {
            closePopover();
        }
        else {
            openPopover(e);
        }
    }

    function handleClickOutside(e) {
        if (popoverContainer == null || popoverContainer.contains(e.target))
            return;

        closePopover();
    }

    document.addEventListener("click", handleClickOutside);
    popoverBtn.addEventListener("click", togglePopover);
};

const contextMenuMap = new Map();

class ContextMenu {
    constructor() {
        this.uuid = UUID();
        this.container = document.createElement("div");
        this.container.id = `menu-${this.uuid}`;
        this.container.classList.add("context-menu");

        contextMenuMap.set(this.uuid, this);

        document.addEventListener("click", (e) => {
            console.log("test");
            if (!this.container.contains(e.target)) {
                console.log("hide!")
                this.hide();
            }
        });
    }

    addMenuItem({ id, label, icon, action }, parentId = null) {
        if (document.getElementById(`menu-${this.uuid}-item-${id}`)) {
            console.error("Unable to add menu item: duplicate id.");
            return;
        }

        const menuItem = document.createElement("div");

        menuItem.id = `menu-${this.uuid}-item-${id}`;
        menuItem.classList.add("menu-item");

        if (icon) {
            const menuIcon = document.createElement("i");
            menuIcon.className = icon;

            menuItem.appendChild(menuIcon);
        }

        const menuLabel = document.createTextNode(label);
        menuItem.appendChild(menuLabel);

        menuItem.addEventListener("click", () => {
            action();
            this.hide();
        });

        this.container.append(menuItem);
    }

    hide() {
        this.container.remove();
    }

    show(x, y) {
        this.container.style.left = `${x}px`;
        this.container.style.top = `${y}px`;

        contextMenuMap.forEach((contextMenu) => {
            contextMenu.hide();
        });

        document.body.appendChild(this.container);
    }
}

class Toaster {
    constructor(message) {
        this.container = this.getContainer();
        this.toaster = document.createElement("div");
        this.toaster.className = "alert fade-in";
        this.toaster.innerHTML = message;
    }

    getContainer() {
        let container = document.getElementById("ui-toaster-container");

        if (container == null) {
            container = document.createElement("div");
            container.id = "ui-toaster-container";
            container.className = "ui-toaster-container";
            document.body.appendChild(container);
        }

        return container;
    }

    dismiss() {
        this.toaster.remove();
    }

    show(duration = 5000) {
        this.container.appendChild(this.toaster);

        setTimeout(this.dismiss.bind(this), duration);
    }
}

const popoverEls = document.querySelectorAll("[data-toggle='popover']");

popoverEls.forEach(popoverButton => handlePopover(popoverButton));

function removeAnimationOnEnd(el, className) {
    el.classList.add(className);

    function animationFinished(e) {
        el.classList.remove(className);
        el.removeEventListener("animationend", animationFinished);
    }

    el.addEventListener("animationend", animationFinished);
}