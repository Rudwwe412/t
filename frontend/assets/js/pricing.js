/**
 * Pricing Module - загрузка и отображение тарифных данных
 */

class PricingManager {
    constructor() {
        this.pricingData = null;
        this.init();
    }

    async init() {
        try {
            await this.loadPricingData();
            this.updatePricingDisplay();
        } catch (error) {
            console.error('Ошибка инициализации тарифов:', error);
        }
    }

    /**
     * Загрузить данные о тарифах из API
     */
    async loadPricingData() {
        try {
            const response = await fetch('/api/v1/pricing/config');

            if (!response.ok) {
                throw new Error(`HTTP ${response.status}: ${response.statusText}`);
            }

            this.pricingData = await response.json();
            console.log('Загружены тарифные данные:', this.pricingData);

        } catch (error) {
            console.error('Ошибка загрузки тарифов:', error);

            // Используем данные по умолчанию в случае ошибки
            this.pricingData = {
                commission: {
                    base_percent: 2.5,
                    per_item_decrement_pct: 0.5,
                    floor_percent: 0.5,
                    min_fee_rub: 790,
                    max_fee_rub: 4000
                },
                subscriptions: [
                    {
                        id: 1,
                        code: 'DEFAULT',
                        name: 'Подписка для дилеров',
                        price_rub: 10000,
                        commission_percent: 0.15,
                        duration_days: 30
                    }
                ]
            };
        }
    }

    /**
     * Обновить отображение тарифов на странице
     */
    updatePricingDisplay() {
        if (!this.pricingData) return;

        const { commission, subscriptions } = this.pricingData;

        // Обновляем данные о комиссии
        if (commission) {
            this.updateElement('minCommission', `${commission.floor_percent}%`);
            this.updateElement('maxCommission', `${commission.base_percent}%`);
            this.updateElement('commissionStep', `${commission.per_item_decrement_pct}%`);
            this.updateElement('minAmount', commission.min_fee_rub);
            this.updateElement('maxAmount', commission.max_fee_rub);
        }

        // Обновляем данные о подписке (используем первую активную)
        if (subscriptions && subscriptions.length > 0) {
            const dealerPlan = subscriptions.find(plan => plan.code === 'DEFAULT') || subscriptions[0];
            this.updateElement('subscriptionPrice', dealerPlan.price_rub);
            this.updateElement('subscriptionCommission', `${dealerPlan.commission_percent}%`);
        }

        console.log('Тарифная информация обновлена на странице');
    }

    /**
     * Обновить элемент на странице
     */
    updateElement(id, value) {
        const element = document.getElementById(id);
        if (element) {
            element.textContent = value;
        } else {
            console.warn(`Элемент с ID "${id}" не найден`);
        }
    }

    /**
     * Рассчитать комиссию для пользователя
     * @param {number} orderAmount - сумма заказа в рублях
     * @param {number} userPurchases - количество покупок пользователя
     * @param {boolean} hasSubscription - есть ли у пользователя активная подписка
     * @returns {object} результат расчета комиссии
     */
    calculateCommission(orderAmount, userPurchases = 0, hasSubscription = false) {
        if (!this.pricingData) {
            throw new Error('Тарифные данные не загружены');
        }

        const { commission, subscriptions } = this.pricingData;

        // Если есть подписка, используем льготную ставку
        if (hasSubscription && subscriptions && subscriptions.length > 0) {
            const dealerPlan = subscriptions.find(plan => plan.code === 'DEFAULT') || subscriptions[0];
            const commissionAmount = orderAmount * (dealerPlan.commission_percent / 100);

            return {
                percent: dealerPlan.commission_percent,
                amount: Math.round(commissionAmount),
                type: 'subscription',
                planName: dealerPlan.name
            };
        }

        // Обычный расчет комиссии
        let currentPercent = commission.base_percent;

        // Снижаем на per_item_decrement_pct за каждую покупку
        currentPercent -= (userPurchases * commission.per_item_decrement_pct);

        // Не может быть ниже минимальной ставки
        currentPercent = Math.max(currentPercent, commission.floor_percent);

        let commissionAmount = orderAmount * (currentPercent / 100);

        // Ограничиваем минимальной и максимальной суммой
        commissionAmount = Math.max(commissionAmount, commission.min_fee_rub);
        commissionAmount = Math.min(commissionAmount, commission.max_fee_rub);

        return {
            percent: currentPercent,
            amount: Math.round(commissionAmount),
            type: 'standard',
            nextDiscountAt: userPurchases + 1
        };
    }

    /**
     * Показать калькулятор комиссии (для будущего использования)
     */
    showCommissionCalculator() {
        // TODO: Реализовать модальное окно с калькулятором комиссии
        console.log('Калькулятор комиссии будет добавлен в следующей версии');
    }

    /**
     * Получить информацию о доступных подписках
     */
    getSubscriptionPlans() {
        return this.pricingData ? this.pricingData.subscriptions : [];
    }

    /**
     * Получить текущую политику комиссий
     */
    getCommissionPolicy() {
        return this.pricingData ? this.pricingData.commission : null;
    }
}

// Инициализация при загрузке страницы
document.addEventListener('DOMContentLoaded', () => {
    window.pricingManager = new PricingManager();
});

// Экспорт для использования в других модулях
if (typeof module !== 'undefined' && module.exports) {
    module.exports = PricingManager;
}