class HomePage {
    constructor() {
        this.container = document.getElementById('popularCategories');
        if (this.container) {
            this.loadPopularCategories();
        }
    }

    async loadPopularCategories() {
        if (!this.container) return;
        try {
            const response = await fetch('/api/v1/catalog/popular-categories?limit=8');
            if (!response.ok) {
                throw new Error('Не удалось получить категории');
            }
            const data = await response.json();
            const categories = data.categories || [];
            this.renderCategories(categories);
        } catch (error) {
            console.error('Ошибка загрузки категорий:', error);
            this.renderError();
        }
    }

    renderCategories(categories) {
        if (!this.container) return;
        if (!categories.length) {
            this.renderError('Категории пока недоступны');
            return;
        }

        this.container.innerHTML = categories.map((category) => {
            const iconHtml = category.image_url
                ? `<img src="${category.image_url}" alt="${category.name}">`
                : '<i class="fas fa-layer-group"></i>';
            const targetUrl = `/catalog?category=${encodeURIComponent(category.handle)}`;
            const countText = this.formatProductCount(category.product_count);

            return `
                <a href="${targetUrl}" class="category-card">
                    <div class="category-icon">
                        ${iconHtml}
                    </div>
                    <h3>${category.name}</h3>
                    <p>${countText}</p>
                </a>
            `;
        }).join('');
    }

    formatProductCount(count) {
        const mod10 = count % 10;
        const mod100 = count % 100;
        if (mod10 === 1 && mod100 !== 11) {
            return `${count} товар`;
        }
        if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
            return `${count} товара`;
        }
        return `${count} товаров`;
    }

    renderError(message = 'Не удалось загрузить категории') {
        if (!this.container) return;
        this.container.innerHTML = `
            <div class="category-card category-card--loading">
                <div class="category-icon"><i class="fas fa-exclamation-circle"></i></div>
                <h3>${message}</h3>
                <p>Попробуйте обновить страницу позже</p>
            </div>
        `;
    }
}

document.addEventListener('DOMContentLoaded', () => {
    new HomePage();
});
